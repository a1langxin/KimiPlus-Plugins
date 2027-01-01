package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
)

type payload struct {
	Event   string `json:"hook_event_name"`
	Session string `json:"session_id"`
	AgentID string `json:"agent_id"`
	CallID  string `json:"tool_call_id"`
	Tool    string `json:"tool_name"`
	Output  string `json:"tool_output"`
	Input   struct {
		Path string `json:"path"`
	} `json:"tool_input"`
	Count int64 `json:"token_count"`
}

type counter struct {
	Anchor  int64  `json:"anchor"`
	Rolled  int64  `json:"rolledOver"`
	Used    int64  `json:"maxUsed"`
	Last    int64  `json:"lastEmitted"`
	Pending int64  `json:"pending,omitempty"`
	Turn    string `json:"turn,omitempty"`
	Step    string `json:"step,omitempty"`
}

type state struct {
	counter
	Budget   int64               `json:"budget"`
	WD       string              `json:"wd"`
	Children map[string]*counter `json:"children,omitempty"`
	Updated  int64               `json:"updated"`
}

func validID(id string) bool {
	if len(id) == 0 || len(id) > 128 || !filepath.IsLocal(id) {
		return false
	}
	for _, c := range id {
		if !(c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

func allowed(p payload) bool {
	if p.Tool == "Read" {
		switch strings.ToLower(filepath.Ext(p.Input.Path)) {
		case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".avif", ".pdf", ".mp4", ".mov", ".webm", ".mkv", ".ico", ".tiff", ".heic":
			return false
		}
	}
	// 宿主只传入前 2000 个 UTF-16 代码单元，达到边界回写会截断长文并丢失图片等非文本块
	trimmed := strings.TrimSpace(p.Output)
	return len(utf16.Encode([]rune(p.Output))) < 2000 && !strings.Contains(p.Output, "<total_tokens>") && !json.Valid([]byte(trimmed))
}

const deleteOnClose = 0x04000000

func lock(file string) (syscall.Handle, error) {
	name, err := syscall.UTF16PtrFromString(file + ".guard")
	if err != nil {
		return 0, err
	}
	for i := 0; i < 100; i++ {
		h, err := syscall.CreateFile(name, syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL|deleteOnClose, 0)
		if err == nil {
			return h, nil
		}
		if err != syscall.Errno(32) && err != syscall.ERROR_ACCESS_DENIED {
			return 0, err
		}
		time.Sleep(10 * time.Millisecond)
	}
	return 0, errors.New("会话忙")
}

func save(file string, st *state) error {
	st.Updated = time.Now().UnixMilli()
	data, err := json.Marshal(st)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(file), ".budget-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), file)
}

func emit(key, text string) error {
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	return enc.Encode(map[string]any{"hookSpecificOutput": map[string]string{key: text}})
}

func tokenTag(n int64) string { return fmt.Sprintf("<total_tokens>%d tokens left</total_tokens>", n) }

func tag(n int64) string { return "<system-reminder>" + tokenTag(n) + "</system-reminder>" }

func run(p payload, budget, delta int64) error {
	if !validID(p.Session) || p.AgentID != "" && !validID(p.AgentID) {
		return nil
	}
	switch p.Event {
	case "SessionStart":
		return emit("additionalContext", "每条用户消息重置虚拟工作预算。<total_tokens> 是本轮剩余量，仅用于安排工作，归零仍可继续。")
	case "UserPromptSubmit", "PreCompact", "PostCompact":
	case "PostToolUse":
	default:
		return nil
	}
	home := os.Getenv("KIMI_CODE_HOME")
	if home == "" {
		user, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		home = filepath.Join(user, ".kimi-code")
	}
	if !filepath.IsAbs(home) {
		return errors.New("用户目录异常")
	}
	base := filepath.Join(home, "token-budget-reminder", "state")
	if err := os.MkdirAll(base, 0700); err != nil {
		return err
	}
	file := filepath.Join(base, p.Session+".json")
	h, err := lock(file)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(h)
	st := state{Budget: budget}
	child := p.AgentID != "" && p.AgentID != "main"
	if p.Event != "UserPromptSubmit" || child {
		b, err := os.ReadFile(file)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		if err = json.Unmarshal(b, &st); err != nil {
			return err
		}
		if st.Budget != budget {
			return nil
		}
	}
	dir, wd, err := agentsDir(home, p.Session, st.WD)
	if err != nil {
		return err
	}
	st.WD = wd
	c := &st.counter
	var s sample
	if p.Event == "PostToolUse" {
		s, err = resolve(dir, p)
		if err != nil {
			return err
		}
		if s.size == 0 {
			return nil
		}
		p.AgentID = s.agent
		child = s.agent != "main"
	}
	if child {
		if st.Children == nil {
			st.Children = make(map[string]*counter)
		}
		c = st.Children[p.AgentID]
		if c == nil || s.turn != "" && c.Turn != "" && s.turn != c.Turn {
			if p.Event != "UserPromptSubmit" && (p.Event != "PostToolUse" || p.CallID == "") {
				return nil
			}
			c = &counter{Last: budget}
			st.Children[p.AgentID] = c
		}
		if s.turn != "" {
			c.Turn = s.turn
		}
	}
	switch p.Event {
	case "UserPromptSubmit", "PreCompact":
		n := p.Count
		if p.Event == "UserPromptSubmit" || n <= 0 {
			agent := p.AgentID
			if agent == "" {
				agent = "main"
			}
			latest, err := readSample(dir, agent, "", "")
			if err != nil {
				return err
			}
			n = latest.size
		}
		if p.Event == "PreCompact" {
			c.Pending = n
			return save(file, &st)
		}
		*c = counter{Anchor: n, Last: budget}
		if err = save(file, &st); err != nil {
			return err
		}
		return emit("additionalContext", tokenTag(budget)+"\n本轮虚拟工作预算，仅供参考，归零也可继续。")
	case "PostCompact":
		if c.Pending <= 0 {
			return nil
		}
		c.Rolled += c.Pending
		c.Pending = 0
		return save(file, &st)
	}
	if c.Last == 0 || s.step != "" && s.step == c.Step {
		return nil
	}
	used := max(c.Used, c.Rolled+s.size-c.Anchor)
	remaining := max(int64(0), budget-used)
	if !allowed(p) || remaining > 0 && c.Last-remaining < delta {
		if used == c.Used {
			return nil
		}
		c.Used = used
		return save(file, &st)
	}
	c.Used, c.Last, c.Step = used, remaining, s.step
	if err = save(file, &st); err != nil {
		return err
	}
	return emit("updatedToolOutput", p.Output+"\n\n"+tag(remaining))
}

func main() {
	if len(os.Args) != 6 || os.Args[1] != "kimi-token-budget-reminder" {
		return
	}
	budget, e1 := strconv.ParseInt(os.Args[2], 10, 64)
	delta, e2 := strconv.ParseInt(os.Args[3], 10, 64)
	if e1 != nil || e2 != nil || budget < 1 || delta < 0 || budget > 1<<53-1 || delta > 1<<53-1 {
		return
	}
	var p payload
	if err := json.NewDecoder(os.Stdin).Decode(&p); err != nil {
		fmt.Fprintln(os.Stderr, "预算提醒：钩子输入格式异常")
		return
	}
	if err := run(p, budget, delta); err != nil {
		fmt.Fprintln(os.Stderr, "预算提醒：", err)
	}
}
