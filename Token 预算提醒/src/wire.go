package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

type usage struct {
	InputOther, InputCacheRead, InputCacheCreation, Output int64
}

type record struct {
	Type, UsageScope string
	Usage            usage
	Event            struct {
		Type, ToolCallID, StepUUID, Name string
		TurnID                           json.RawMessage
		Usage                            usage
	}
}

type sample struct {
	agent, turn, step string
	size              int64
}

func agentsDir(home, session, cached string) (string, string, error) {
	root := filepath.Join(home, "sessions")
	locate := func(wd string) string {
		if !filepath.IsLocal(wd) || filepath.Base(wd) != wd {
			return ""
		}
		for _, id := range []string{session, "session_" + session} {
			p := filepath.Join(root, wd, id, "agents")
			if info, err := os.Stat(p); err == nil && info.IsDir() {
				return p
			}
		}
		return ""
	}
	if dir := locate(cached); dir != "" {
		return dir, cached, nil
	}
	entries, err := os.ReadDir(root)
	if os.IsNotExist(err) {
		return "", "", nil
	}
	if err != nil {
		return "", "", err
	}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		if dir := locate(e.Name()); dir != "" {
			return dir, e.Name(), nil
		}
	}
	return "", "", nil
}

func readSample(dir, agent, call, tool string) (sample, error) {
	var s sample
	if dir == "" {
		return s, nil
	}
	file, err := os.Open(filepath.Join(dir, agent, "wire.jsonl"))
	if os.IsNotExist(err) {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	defer file.Close()
	stat, err := file.Stat()
	if err != nil {
		return s, err
	}
	end := stat.Size()
	floor := max(int64(0), end-(4<<20))
	var suffix []byte
	matched := call == ""
	for end > floor {
		start := max(floor, end-max(int64(64<<10), int64(len(suffix))))
		buf := make([]byte, end-start+int64(len(suffix)))
		if _, err = file.ReadAt(buf[:end-start], start); err != nil {
			return s, err
		}
		copy(buf[end-start:], suffix)
		end = start
		for {
			i := bytes.LastIndexByte(buf, '\n')
			if i < 0 && start > 0 {
				suffix = buf
				break
			}
			line := buf[i+1:]
			if bytes.Contains(line, []byte(`"usage.record"`)) || bytes.Contains(line, []byte(`"step.end"`)) ||
				bytes.Contains(line, []byte(`"tool.call"`)) || bytes.Contains(line, []byte(`"step.begin"`)) {
				var r record
				if json.Unmarshal(line, &r) == nil {
					u := r.Usage
					isUsage := r.Type == "usage.record" && (r.UsageScope == "" || r.UsageScope == "turn")
					if r.Type == "context.append_loop_event" {
						e := r.Event
						switch e.Type {
						case "tool.call":
							if call != "" && e.ToolCallID == call && (e.Name == "" || e.Name == tool) {
								matched, s.turn, s.step = true, string(e.TurnID), e.StepUUID
							}
						case "step.end":
							isUsage, u = true, e.Usage
						case "step.begin":
							if call != "" {
								return sample{}, nil
							}
						}
					}
					if isUsage {
						if !matched {
							return sample{}, nil
						}
						n := u.InputOther + u.InputCacheRead + u.InputCacheCreation + u.Output
						if n > 0 && n <= 1<<53-1 {
							s.agent, s.size = agent, n
							return s, nil
						}
					}
				}
			}
			if i < 0 {
				break
			}
			buf = buf[:i]
		}
	}
	return sample{}, nil
}

func resolve(dir string, p payload) (sample, error) {
	if p.AgentID != "" {
		return readSample(dir, p.AgentID, p.CallID, p.Tool)
	}
	main, err := readSample(dir, "main", p.CallID, p.Tool)
	if err != nil || dir == "" {
		return main, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return sample{}, err
	}
	for _, e := range entries {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), "agent-") || !validID(e.Name()) {
			continue
		}
		if p.CallID == "" {
			return sample{}, nil
		}
		s, err := readSample(dir, e.Name(), p.CallID, p.Tool)
		if err != nil {
			return sample{}, err
		}
		if s.size > 0 {
			if main.size > 0 {
				return sample{}, nil
			}
			main = s
		}
	}
	return main, nil
}
