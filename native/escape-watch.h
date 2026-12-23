#ifndef VOCA_ESCAPE_WATCH_H
#define VOCA_ESCAPE_WATCH_H
#include <ApplicationServices/ApplicationServices.h>
#include <Carbon/Carbon.h>
#include <stdio.h>
#include <unistd.h>

// Runs only while Voca is recording or transcribing. It looks for Esc whatever
// modifiers are held, and never reads, prints or changes any other key.

typedef struct { bool seen_up; } VocaEscapeKey;

static bool voca_escape_pressed(VocaEscapeKey *key, bool down) {
    if (!down) { key->seen_up = true; return false; }
    bool pressed = key->seen_up;
    key->seen_up = false;
    return pressed;
}

static CFMachPortRef escape_tap;
static VocaEscapeKey escape_key = {0};
static pid_t escape_parent;

static CGEventRef escape_event(CGEventTapProxy proxy, CGEventType type, CGEventRef event, void *context) {
    (void)proxy;
    (void)context;
    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        if (escape_tap) CGEventTapEnable(escape_tap, true);
    } else if (type == kCGEventKeyDown &&
        CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode) == kVK_Escape &&
        !CGEventGetIntegerValueField(event, kCGKeyboardEventAutorepeat)) {
        puts("escape");
    }
    return event;
}

// Also covers the case where macOS refuses the event tap.
static void escape_poll(CFRunLoopTimerRef timer, void *context) {
    (void)timer;
    (void)context;
    if (getppid() != escape_parent) { CFRunLoopStop(CFRunLoopGetCurrent()); return; }
    if (voca_escape_pressed(&escape_key, CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, kVK_Escape)))
        puts("escape");
}

static int voca_watch_escape(void) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    escape_parent = getppid();
    escape_tap = CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap,
        kCGEventTapOptionListenOnly, CGEventMaskBit(kCGEventKeyDown), escape_event, NULL);
    if (escape_tap) {
        CFRunLoopSourceRef source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, escape_tap, 0);
        if (source) { CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes); CFRelease(source); }
        CGEventTapEnable(escape_tap, true);
    }
    CFRunLoopTimerRef timer = CFRunLoopTimerCreate(kCFAllocatorDefault,
        CFAbsoluteTimeGetCurrent(), 0.02, 0, 0, escape_poll, NULL);
    CFRunLoopAddTimer(CFRunLoopGetCurrent(), timer, kCFRunLoopCommonModes);
    puts(escape_tap ? "watching" : "watching-state");
    CFRunLoopRun();
    return 0;
}
#endif
