#ifndef VOCA_TYPED_SPACE_H
#define VOCA_TYPED_SPACE_H
#include <ApplicationServices/ApplicationServices.h>
#include <unistd.h>

// Some fields, such as browser address bars, strip the space that ends a paste.
// This reads only the one character before the cursor, and prints only yes or no.

typedef enum { VOCA_SPACE_UNKNOWN, VOCA_SPACE_PRESENT, VOCA_SPACE_MISSING } VocaSpace;

static CFTypeRef voca_copy_attribute(AXUIElementRef element, CFStringRef name, CFTypeID type) {
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess || !value) return NULL;
    if (CFGetTypeID(value) == type) return value;
    CFRelease(value);
    return NULL;
}

static bool voca_is_plain_text_field(AXUIElementRef element) {
    CFStringRef role = voca_copy_attribute(element, kAXRoleAttribute, CFStringGetTypeID());
    if (!role) return false;
    bool text = CFEqual(role, kAXTextFieldRole) || CFEqual(role, kAXTextAreaRole) || CFEqual(role, kAXComboBoxRole);
    CFRelease(role);
    if (!text) return false;
    CFStringRef subrole = voca_copy_attribute(element, kAXSubroleAttribute, CFStringGetTypeID());
    bool secure = subrole && CFEqual(subrole, kAXSecureTextFieldSubrole);
    if (subrole) CFRelease(subrole);
    return !secure;
}

static VocaSpace voca_space_in_field(AXUIElementRef field, UniChar last_pasted) {
    VocaSpace result = VOCA_SPACE_UNKNOWN;
    AXValueRef selection = NULL;
    CFStringRef text = NULL;
    CFRange range = {0, 0};
    if (voca_is_plain_text_field(field) &&
        (selection = (AXValueRef)voca_copy_attribute(field, kAXSelectedTextRangeAttribute, AXValueGetTypeID())) &&
        AXValueGetValue(selection, kAXValueTypeCFRange, &range) && range.length == 0 && range.location > 0 &&
        (text = voca_copy_attribute(field, kAXValueAttribute, CFStringGetTypeID())) &&
        range.location <= CFStringGetLength(text)) {
        UniChar before = CFStringGetCharacterAtIndex(text, range.location - 1);
        if (before == ' ' || before == 0x00A0) result = VOCA_SPACE_PRESENT;
        else if (before == last_pasted) result = VOCA_SPACE_MISSING;
    }
    if (text) CFRelease(text);
    if (selection) CFRelease(selection);
    return result;
}

static VocaSpace voca_space_before_cursor(AXUIElementRef app, UniChar last_pasted) {
    AXUIElementRef field = (AXUIElementRef)voca_copy_attribute(app, kAXFocusedUIElementAttribute, AXUIElementGetTypeID());
    if (!field) return VOCA_SPACE_UNKNOWN;
    VocaSpace result = voca_space_in_field(field, last_pasted);
    CFRelease(field);
    return result;
}

static pid_t voca_front_app(void) {
    CFArrayRef windows = CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    pid_t pid = 0;
    for (CFIndex i = 0; windows && !pid && i < CFArrayGetCount(windows); i++) {
        CFDictionaryRef window = CFArrayGetValueAtIndex(windows, i);
        CFNumberRef layer = CFDictionaryGetValue(window, kCGWindowLayer);
        CFNumberRef owner = CFDictionaryGetValue(window, kCGWindowOwnerPID);
        int level = -1;
        if (layer && owner && CFNumberGetValue(layer, kCFNumberIntType, &level) && level == 0)
            CFNumberGetValue(owner, kCFNumberIntType, &pid);
    }
    if (windows) CFRelease(windows);
    return pid;
}

// The paste is asynchronous, so look again until the field has caught up.
static VocaSpace voca_check_space(pid_t pid, UniChar last_pasted) {
    if (pid <= 0) return VOCA_SPACE_UNKNOWN;
    AXUIElementRef app = AXUIElementCreateApplication(pid);
    AXUIElementSetMessagingTimeout(app, 0.25f);
    VocaSpace result = VOCA_SPACE_UNKNOWN;
    for (int attempt = 0; attempt < 6 && result == VOCA_SPACE_UNKNOWN; attempt++) {
        usleep(60 * 1000);
        result = voca_space_before_cursor(app, last_pasted);
    }
    CFRelease(app);
    return result;
}
#endif
