//go:build windows

package main

import (
	"log"
	"os"
	"path/filepath"
	"runtime"
	"unsafe"

	webview "github.com/jchv/go-webview2"
	"github.com/jchv/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

func openWindow(url string) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	user32 := windows.NewLazySystemDLL("user32.dll")
	title := windows.StringToUTF16Ptr("邻享")
	class := windows.StringToUTF16Ptr("webview")
	existing, _, _ := user32.NewProc("FindWindowW").Call(uintptr(unsafe.Pointer(class)), uintptr(unsafe.Pointer(title)))
	if existing != 0 {
		user32.NewProc("ShowWindow").Call(existing, 9)
		user32.NewProc("SetForegroundWindow").Call(existing)
		return
	}
	if _, err := webviewloader.GetInstalledVersion(); err != nil {
		desktopError("需要 Microsoft WebView2 Runtime 才能打开邻享。请从微软官网安装后重试。")
		return
	}
	user32.NewProc("SetProcessDpiAwarenessContext").Call(^uintptr(3))
	data, _ := os.UserConfigDir()
	w := webview.NewWithOptions(webview.WebViewOptions{
		AutoFocus:     true,
		DataPath:      filepath.Join(data, "LinShareGo", "desktop-webview"),
		WindowOptions: webview.WindowOptions{Title: "邻享", Width: 1180, Height: 840, Center: true, IconId: 2},
	})
	if w == nil {
		desktopError("邻享窗口未能启动，请重新打开应用。详情可查看共享服务日志。")
		return
	}
	defer w.Destroy()
	w.SetSize(640, 540, webview.HintMin)
	dwmSetAttribute := windows.NewLazySystemDLL("dwmapi.dll").NewProc("DwmSetWindowAttribute")
	// DWM colors use COLORREF (0x00BBGGRR), matching the light sharing surface.
	for _, attribute := range []struct{ id, value uint32 }{
		{20, 0},          // Light native window controls.
		{33, 2},          // Rounded window corners.
		{34, 0x00e6dce0}, // Border: subtle cool gray.
		{35, 0x00f8f2ee}, // Caption: #eef2f8.
		{36, 0x002a170f}, // Title: #0f172a.
	} {
		dwmSetAttribute.Call(uintptr(w.Window()), uintptr(attribute.id), uintptr(unsafe.Pointer(&attribute.value)), 4)
	}
	w.Init("document.addEventListener('DOMContentLoaded',()=>document.documentElement.classList.add('desktop'))")
	w.Navigate(url)
	w.Run()
}

func desktopError(message string) {
	log.Print(message)
	windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW").Call(0,
		uintptr(unsafe.Pointer(windows.StringToUTF16Ptr(message))),
		uintptr(unsafe.Pointer(windows.StringToUTF16Ptr("邻享"))), 0x10)
}

func openLocalFile(path string) error {
	verb, err := windows.UTF16PtrFromString("open")
	if err != nil {
		return err
	}
	file, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	r, _, callErr := windows.NewLazySystemDLL("shell32.dll").NewProc("ShellExecuteW").Call(
		0,
		uintptr(unsafe.Pointer(verb)),
		uintptr(unsafe.Pointer(file)),
		0,
		0,
		1,
	)
	if r <= 32 {
		return callErr
	}
	return nil
}
