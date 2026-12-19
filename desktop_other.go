//go:build !windows

package main

func openWindow(url string)            {}
func openLocalFile(path string) error { return nil }
