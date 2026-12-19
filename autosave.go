package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func saveCategory(kind string) string {
	switch kind {
	case "image":
		return "图片"
	case "video":
		return "视频"
	default:
		return "文件"
	}
}

func (a *App) autoSaveLoop(ctx context.Context) {
	home, err := os.UserHomeDir()
	if err != nil {
		return
	}
	root := filepath.Join(home, "Downloads", "邻享")
	saved := map[string]string{}
	ledger := filepath.Join(a.dir, "saved.json")
	if data, err := os.ReadFile(ledger); err == nil {
		_ = json.Unmarshal(data, &saved)
	}
	if saved == nil {
		saved = map[string]string{}
	}
	ticker := time.NewTicker(4 * time.Second)
	defer ticker.Stop()
	for {
		a.saveMu.Lock()
		if data, err := os.ReadFile(ledger); err == nil {
			_ = json.Unmarshal(data, &saved)
		}
		a.autoSaveOnce(ctx, root, saved, ledger)
		a.saveMu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (a *App) autoSaveOnce(ctx context.Context, root string, saved map[string]string, ledger string) {
	a.mu.RLock()
	enabled := a.shelf.AutoSave
	peers := []Peer{}
	for _, p := range a.peers {
		peers = append(peers, *p)
	}
	a.mu.RUnlock()
	if !enabled {
		return
	}
	var saveErr error
	for _, p := range peers {
		if !p.Online || !p.Enabled || p.Locked {
			continue
		}
		for _, item := range p.Items {
			a.mu.RLock()
			enabled = a.shelf.AutoSave
			a.mu.RUnlock()
			if !enabled || ctx.Err() != nil {
				return
			}
			key := p.ID + "/" + item.ID
			if item.Kind == "text" || saved[key] != "" {
				continue
			}
			path, err := a.saveRemote(ctx, root, p.ID, item)
			if err != nil {
				saveErr = err
				continue
			}
			saved[key] = path
			if err := atomicJSON(ledger, saved); err != nil {
				saveErr = err
			}
		}
	}
	a.mu.Lock()
	a.saveError = ""
	if saveErr != nil {
		a.saveError = "自动保存失败，将重试：" + saveErr.Error()
	}
	a.mu.Unlock()
}

func sanitizeSaveName(raw string) string {
	return strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '_'
		}
		return r
	}, raw)
}

func writeUniqueFile(dir, name string, r io.Reader, expectedSize int64) (string, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	f, err := os.CreateTemp(dir, ".接收-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	n, err := io.Copy(f, r)
	if err != nil {
		return "", err
	}
	if expectedSize >= 0 && n != expectedSize {
		return "", fmt.Errorf("%s 未传完", name)
	}
	if err := f.Close(); err != nil {
		return "", err
	}
	// Reserve a unique destination without overwriting a user's existing file.
	path := filepath.Join(dir, name)
	for i := 1; ; i++ {
		reserved, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if os.IsExist(err) {
			path = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, filepath.Ext(name)), i, filepath.Ext(name)))
			continue
		}
		if err != nil {
			return "", err
		}
		reserved.Close()
		break
	}
	if err := os.Rename(f.Name(), path); err != nil {
		_ = os.Remove(path)
		return "", err
	}
	return path, nil
}

func (a *App) saveRemote(ctx context.Context, root, peer string, item Item) (string, error) {
	name := sanitizeSaveName(item.Name)
	dir := filepath.Join(root, saveCategory(item.Kind))
	req, err := http.NewRequestWithContext(ctx, "GET", a.uiURL+"/api/content/"+url.PathEscape(peer)+"/"+url.PathEscape(item.ID), nil)
	if err != nil {
		return "", err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return "", fmt.Errorf("%s：HTTP %d", item.Name, res.StatusCode)
	}
	return writeUniqueFile(dir, name, res.Body, item.Size)
}

func (a *App) saveManual(ctx context.Context, root, peer, id string) (string, string, string, error) {
	if root == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", "", "", err
		}
		root = filepath.Join(home, "Downloads", "邻享")
	}
	var target *Item
	a.mu.Lock()
	if peer == "self" {
		for _, entry := range a.shelf.Items {
			if entry.ID == id {
				copy := entry
				target = &copy
				break
			}
		}
	} else if p := a.peers[peer]; p != nil {
		p.expireItems(time.Now())
		for _, entry := range p.Items {
			if entry.ID == id {
				if entry.Kind != "text" && (!p.Online || !p.Enabled || p.Locked) {
					a.mu.Unlock()
					return "", "", "", fmt.Errorf("设备已离线或暂停共享")
				}
				copy := entry
				target = &copy
				break
			}
		}
	}
	a.mu.Unlock()
	if target == nil {
		return "", "", "", fmt.Errorf("内容不存在或已过期")
	}

	a.saveMu.Lock()
	ledger := filepath.Join(a.dir, "saved.json")
	saved := map[string]string{}
	if data, err := os.ReadFile(ledger); err == nil {
		_ = json.Unmarshal(data, &saved)
	}
	key := peer + "/" + target.ID
	savedPath := saved[key]
	if savedPath != "" {
		if info, err := os.Stat(savedPath); err != nil || info.IsDir() || (target.Size >= 0 && info.Size() != target.Size) {
			savedPath = ""
		}
	}
	if savedPath == "" {
		var err error
		if target.Kind == "text" {
			data := target.Text
			savedPath, err = writeUniqueFile(filepath.Join(root, "文件"), "文字片段.txt", strings.NewReader(data), int64(len(data)))
		} else if peer == "self" {
			f, openErr := os.Open(filepath.Join(a.dir, "files", target.ID))
			if openErr != nil {
				a.saveMu.Unlock()
				return "", "", "", openErr
			}
			savedPath, err = writeUniqueFile(filepath.Join(root, saveCategory(target.Kind)), sanitizeSaveName(target.Name), f, target.Size)
			f.Close()
		} else {
			savedPath, err = a.saveRemote(ctx, root, peer, *target)
		}
		if err != nil {
			a.saveMu.Unlock()
			return "", "", "", err
		}
		saved[key] = savedPath
		_ = atomicJSON(ledger, saved)
	}
	a.saveMu.Unlock()

	token := randomID()
	a.mu.Lock()
	a.openPaths[token] = savedPath
	a.mu.Unlock()
	return token, target.Kind, filepath.Base(savedPath), nil
}
