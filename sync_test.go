package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestRefreshRacesStaleAddresses(t *testing.T) {
	sender, receiver := newTestApp(t), newTestApp(t)
	item, _ := sender.add("", "", "fresh content", nil)
	live := httptest.NewServer(sender.publicHandler())
	defer live.Close()
	stalled := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
	}))
	defer stalled.Close()
	p := &Peer{ID: sender.shelf.ID}
	for i := 0; i < 11; i++ {
		p.Addresses = append(p.Addresses, strings.TrimPrefix(stalled.URL, "http://"))
	}
	address := strings.TrimPrefix(live.URL, "http://")
	p.Addresses = append(p.Addresses, address)
	receiver.peers[p.ID] = p
	start := time.Now()
	receiver.refresh(context.Background())
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("working address blocked by stale addresses: %s", elapsed)
	} else {
		t.Logf("11 stalled addresses, reachable address last: %s", elapsed)
	}
	if !p.Online || len(p.Items) != 1 || p.Items[0].ID != item.ID || p.Addresses[0] != address {
		t.Fatalf("fresh catalog or reachable address missing: %+v", p)
	}
}

func TestManualRefreshDuringBackgroundRound(t *testing.T) {
	sender, receiver := newTestApp(t), newTestApp(t)
	entered, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	remote := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			close(entered)
			<-release
			writeJSON(w, Catalog{ID: sender.shelf.ID, Enabled: true, Items: []Item{}})
			return
		}
		sender.publicHandler().ServeHTTP(w, r)
	}))
	defer remote.Close()
	p := &Peer{ID: sender.shelf.ID, Addresses: []string{strings.TrimPrefix(remote.URL, "http://")}}
	receiver.peers[p.ID] = p
	background := make(chan struct{})
	go func() { receiver.refresh(context.Background()); close(background) }()
	<-entered
	item, _ := sender.add("", "", "published during refresh", nil)
	manual := make(chan *httptest.ResponseRecorder, 1)
	go func() { manual <- localCall(receiver, "POST", "/api/refresh", "") }()
	select {
	case <-manual:
		close(release)
		<-background
		t.Fatal("manual refresh reported success without refreshing")
	case <-time.After(500 * time.Millisecond):
	}
	close(release)
	w := <-manual
	<-background
	if w.Code != 200 || len(p.Items) != 1 || p.Items[0].ID != item.ID || calls.Load() != 2 {
		t.Fatalf("manual refresh did not fetch current catalog: %s, %+v", w.Body.String(), p)
	}
}

func TestManualRefreshIncludesDiscoveredPeer(t *testing.T) {
	sender, receiver := newTestApp(t), newTestApp(t)
	item, _ := sender.add("", "", "first discovery", nil)
	remote := httptest.NewServer(sender.publicHandler())
	defer remote.Close()

	discovered := make(chan struct{})
	go func() {
		<-receiver.announceNow
		time.Sleep(50 * time.Millisecond) // The reply arrives after the discovery request.
		receiver.remember(sender.shelf.ID, "sender", strings.TrimPrefix(remote.URL, "http://"), sender.revision)
		close(discovered)
	}()
	w := localCall(receiver, "POST", "/api/refresh", "")
	select {
	case <-discovered:
	default:
		t.Fatal("manual refresh returned before the discovery reply")
	}
	peer := receiver.peers[sender.shelf.ID]
	if w.Code != 200 || !peer.Online || len(peer.Items) != 1 || peer.Items[0].ID != item.ID {
		t.Fatalf("manual refresh did not fetch the newly discovered device: %s, %+v", w.Body.String(), peer)
	}
}

func TestDiscoveryAndCatalogChangesWakeRefresh(t *testing.T) {
	sender, receiver := newTestApp(t), newTestApp(t)
	remote := httptest.NewServer(sender.publicHandler())
	defer remote.Close()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { receiver.refreshLoop(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	address := strings.TrimPrefix(remote.URL, "http://")
	for i := 0; i < 2; i++ {
		item, _ := sender.add("", "", "new publication", nil)
		select {
		case <-sender.announceNow:
		default:
			t.Fatal("publication did not request immediate announcement")
		}
		receiver.remember(sender.shelf.ID, "sender", address, sender.revision)
		deadline := time.Now().Add(time.Second)
		for {
			receiver.mu.RLock()
			p := receiver.peers[sender.shelf.ID]
			found := len(p.Items) == i+1 && p.Items[i].ID == item.ID
			receiver.mu.RUnlock()
			if found {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("discovery/change waited for the periodic refresh")
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
}

func TestOfflinePeersDoNotQueueHealthyPeer(t *testing.T) {
	sender, receiver := newTestApp(t), newTestApp(t)
	live := httptest.NewServer(sender.publicHandler())
	defer live.Close()
	stalled := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
	}))
	defer stalled.Close()
	for _, id := range []string{"a", "b", "c", "d", "e", "f", "g", "h"} {
		receiver.peers[id] = &Peer{ID: id, Addresses: []string{strings.TrimPrefix(stalled.URL, "http://")}}
	}
	receiver.remember(sender.shelf.ID, "sender", strings.TrimPrefix(live.URL, "http://"), 0)
	start := time.Now()
	done := make(chan struct{})
	go func() { receiver.refresh(context.Background()); close(done) }()
	deadline := start.Add(time.Second)
	for {
		receiver.mu.RLock()
		online := receiver.peers[sender.shelf.ID].Online
		receiver.mu.RUnlock()
		if online || time.Now().After(deadline) {
			if !online {
				t.Error("healthy device queued behind offline devices")
			}
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	<-done
	if elapsed := time.Since(start); elapsed > 4*time.Second {
		t.Fatalf("offline refresh exceeded round budget: %s", elapsed)
	}
}
