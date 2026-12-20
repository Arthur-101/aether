"""
Aether Global Hotkey Manager
Monitors configurable pynput hotkey holds for dictation, Circle to Ask, the
voice assistant, and Drag + modifier Radial Wheel gestures.
"""

import logging
import threading
from typing import Any, Callable, Dict, Optional

import numpy as np
import keyboard as kb
from pynput import keyboard
from pyperclip import copy as clipboard_copy
from ..ai.errors import ModelNotConfiguredError
from ..ai.llm_router import llm_router
from ..ai.prompts import build_assistant_messages
from ..ai.stt_engine import stt_engine
from ..ai.tts_engine import tts_engine
from ..chat_execution import summarize_tool_calls
from ..config_manager import config_manager
from ..db.sessions import session_manager
from ..mcp_tools.server import get_openai_tool_schemas
from .explorer_spy import DragShiftDetector
from .hotkey_parser import HotkeyBinding, key_name, modifier_name, parse_hotkey
from .window_context import get_active_window_context

_ACTIONS = (
    "dictation",
    "circle_to_ask",
    "toggle_drawer",
    "open_island",
    "window_screenshot",
)
logger = logging.getLogger("aether.hotkeys")

# A quick press of the shared open/voice shortcut opens the island; holding it
# past this threshold starts voice capture. The delay only applies to the voice
# action, so an accidental tap never opens the microphone.
VOICE_HOLD_SECONDS = 0.3

# Voice failures are easy to miss because the pill returns to idle immediately.
# These messages are sent through the normal ERROR toast so the user knows why
# nothing happened and where to fix it.
STT_UNAVAILABLE_NOTICE = (
    "Speech-to-text isn't available. Choose the Phonon-2 folder or a cloud "
    "provider with a saved key in Settings → Voice Engine."
)
TTS_UNAVAILABLE_NOTICE = (
    "Voice output isn't available. The reply is in Quick Chat; choose a local "
    "TTS model or a cloud provider with a saved key in Settings → Voice Engine."
)
TTS_FAILED_NOTICE = "Voice output failed. The reply is in Quick Chat."

# Raw Win32 messages and flags seen by the low-level hook (see
# `_win32_event_filter`). pynput hands the filter these instead of a Key.
_WM_KEYDOWN = 0x0100
_WM_SYSKEYDOWN = 0x0104  # Alt is held, which is how Alt+Space arrives
_WM_KEYUP = 0x0101
_WM_SYSKEYUP = 0x0105
_PRESS_MESSAGES = (_WM_KEYDOWN, _WM_SYSKEYDOWN)
_RELEASE_MESSAGES = (_WM_KEYUP, _WM_SYSKEYUP)
_KBDLLHOOKSTRUCT_INJECTED = 0x10

MODIFIER_NAMES = ("ctrl", "cmd", "alt", "shift")
# Virtual-key codes for the keys a shortcut can use; everything else (media
# keys, IME keys) is left to the system untouched.
_VK_KEYS = {
    0x08: "backspace",
    0x09: "tab",
    0x0D: "enter",
    0x1B: "esc",
    0x20: "space",
    0x10: "shift",
    0x11: "ctrl",
    0x12: "alt",
    0x5B: "cmd",
    0x5C: "cmd",
    0x21: "page_up",
    0x22: "page_down",
    0x23: "end",
    0x24: "home",
    0x25: "left",
    0x26: "up",
    0x27: "right",
    0x28: "down",
    0x2E: "delete",
}
_LABELS = {"ctrl": "Ctrl", "cmd": "Win", "alt": "Alt", "shift": "Shift", "space": "Space"}


def key_from_vk(vk: int) -> str:
    """Normalizes a Win32 virtual-key code the way `key_name` names a Key."""
    if vk in _VK_KEYS:
        return _VK_KEYS[vk]
    if 0x41 <= vk <= 0x5A:
        return chr(vk).lower()
    if 0x30 <= vk <= 0x39:
        return chr(vk)
    if 0x70 <= vk <= 0x7B:
        return f"f{vk - 0x6F}"
    return ""


def _label(name: str) -> str:
    """Spells a normalized key the way the Settings recorder writes it."""
    if name in _LABELS:
        return _LABELS[name]
    if len(name) == 1 or (name[:1] == "f" and name[1:].isdigit()):
        return name.upper()
    return name


def combo_label(pressed: Any, name: str) -> str:
    """Renders the shortcut that just completed, or '' for modifiers only.

    *name* is the key that was pressed last, so a held Ctrl reports
    ``Ctrl + Space`` rather than every key that happens to be down.
    """
    if not name or name in MODIFIER_NAMES:
        return ""
    held = [modifier for modifier in MODIFIER_NAMES if modifier in pressed]
    return " + ".join(_label(token) for token in held + [name])


class HotkeyManager:
    """Manages global hotkey listeners and dispatches AI/voice/overlay actions."""

    def __init__(
        self,
        on_voice_state: Optional[Callable[[str, str], None]] = None,
        on_show_wheel: Optional[Callable[[int, int, str, str], None]] = None,
        on_circle_to_ask: Optional[Callable[[], None]] = None,
        on_session_updated: Optional[Callable[[Dict[str, Any]], None]] = None,
        on_wheel_move: Optional[Callable[[int, int], None]] = None,
        on_open_island: Optional[Callable[[], None]] = None,
        on_window_screenshot: Optional[Callable[[], None]] = None,
        on_hotkey_captured: Optional[Callable[[str], None]] = None,
        on_error: Optional[Callable[[str], None]] = None,
        hold_threshold: float = VOICE_HOLD_SECONDS,
    ):
        self.on_voice_state = on_voice_state or (lambda state, text: None)
        self.on_show_wheel = on_show_wheel or (lambda x, y, path, ext: None)
        self.on_circle_to_ask = on_circle_to_ask or (lambda: None)
        self.on_session_updated = on_session_updated or (lambda data: None)
        self.on_wheel_move = on_wheel_move or (lambda x, y: None)
        self.on_open_island = on_open_island or (lambda: None)
        self.on_window_screenshot = on_window_screenshot or (lambda: None)
        self.on_hotkey_captured = on_hotkey_captured or (lambda keys: None)
        self.on_error = on_error or (lambda message: None)
        self.hold_threshold = max(0.0, float(hold_threshold))

        self._pressed: set[str] = set()
        self._active: set[str] = set()
        # Keys whose key-down was swallowed from the rest of the system; their
        # key-up has to be swallowed with it or apps see a release on its own.
        self._swallowed: set[str] = set()
        self._lock = threading.RLock()
        self._bindings: Dict[str, HotkeyBinding] = {}
        self._voice_hold_pending = False
        self._voice_hold_timer: Optional[threading.Timer] = None
        self._voice_hold_paired = False
        self._listener: Optional[keyboard.Listener] = None
        self.suspended = False
        self.drag_detector = DragShiftDetector(
            on_trigger_callback=self._handle_wheel_trigger,
            on_move_callback=self._handle_wheel_move,
        )
        self.reload(config_manager.get("hotkeys") or {})

    def reload(self, new_config: Optional[Dict[str, Any]] = None) -> None:
        """Applies new hotkey bindings immediately, without restarting listeners."""
        cfg = new_config if isinstance(new_config, dict) else config_manager.get("hotkeys") or {}
        # An empty binding must stay disabled. parse_hotkey("") produces a
        # wildcard binding that matches every key press.
        bindings = {}
        for action in _ACTIONS:
            raw = str(cfg.get(action, "")).strip()
            if raw:
                bindings[action] = parse_hotkey(raw)
        with self._lock:
            self._clear_voice_hold()
            self._bindings = bindings
            self.drag_detector.set_modifier(
                modifier_name(str(cfg.get("radial_wheel_modifier", "shift")))
            )

    def _clear_voice_hold(self) -> None:
        """Cancels a pending hold without touching an already-active voice run."""
        timer = self._voice_hold_timer
        self._voice_hold_timer = None
        self._voice_hold_pending = False
        self._voice_hold_paired = False
        if timer is not None:
            timer.cancel()

    def _shares_voice_binding(self) -> bool:
        open_binding = self._bindings.get("open_island")
        voice_binding = self._bindings.get("toggle_drawer")
        return bool(open_binding and voice_binding and open_binding == voice_binding)

    def _arm_voice_hold(self, paired: bool) -> None:
        """Defers voice capture so a tap can be recognised as an open gesture."""
        if self._voice_hold_pending or "toggle_drawer" in self._active:
            return
        self._voice_hold_pending = True
        self._voice_hold_paired = paired
        timer = threading.Timer(self.hold_threshold, self._begin_voice_hold)
        timer.daemon = True
        self._voice_hold_timer = timer
        timer.start()

    def _begin_voice_hold(self) -> None:
        with self._lock:
            if not self._voice_hold_pending or self.suspended:
                return
            binding = self._bindings.get("toggle_drawer")
            if not binding or not binding.matches(frozenset(self._pressed)):
                self._clear_voice_hold()
                return
            self._voice_hold_pending = False
            self._voice_hold_timer = None
            self._start_action("toggle_drawer")

    def _open_island(self) -> None:
        if "open_island" in self._active:
            return
        # Track the held binding so auto-repeat cannot fire the callback again.
        self._active.add("open_island")
        self.on_open_island()

    def _handle_wheel_trigger(self, x: int, y: int, file_path: str, ext: str) -> None:
        self.on_show_wheel(x, y, file_path, ext)

    def _handle_wheel_move(self, x: int, y: int) -> None:
        self.on_wheel_move(x, y)

    def set_suspended(self, suspended: bool) -> None:
        """Temporarily ignores actions while Settings records a new shortcut."""
        self.suspended = suspended
        with self._lock:
            self._pressed.clear()
            self._swallowed.clear()
            self._clear_voice_hold()
            if suspended:
                self._active.clear()
                self._stop_recording_safe()

    def _start_recording_safe(self) -> None:
        try:
            stt_engine.recorder.start_recording()
            stt_engine.prewarm()
        except Exception:
            pass

    def _stop_recording_safe(self) -> np.ndarray:
        try:
            return stt_engine.recorder.stop_recording()
        except Exception:
            return np.zeros(0, dtype=np.float32)

    def _start_action(self, action: str) -> None:
        if action in self._active:
            return
        self._active.add(action)
        if action == "dictation":
            self._start_recording_safe()
            self.on_voice_state("listening", "Listening for dictation...")
        elif action == "circle_to_ask":
            self.on_voice_state("listening", "Draw around anything to ask...")
            self.on_circle_to_ask()
            self._start_recording_safe()
        elif action == "toggle_drawer":
            self._start_recording_safe()
            self.on_voice_state("listening", "Listening for question...")
        elif action == "window_screenshot":
            self.on_window_screenshot()

    def _stop_action(self, action: str) -> None:
        if action not in self._active:
            return
        self._active.discard(action)
        if action == "dictation":
            threading.Thread(target=self._process_dictation_release, daemon=True).start()
        elif action == "circle_to_ask":
            self._stop_recording_safe()
            self.on_voice_state("idle", "")
        elif action == "toggle_drawer":
            threading.Thread(target=self._process_assistant_release, daemon=True).start()

    def _on_key_press(self, key: Any) -> None:
        name = key_name(key)
        with self._lock:
            # pynput repeats on_press while a key is held. Only the first event
            # should arm a gesture or fire a one-shot callback.
            if name in self._pressed:
                return
            self._pressed.add(name)
            if self.suspended:
                # Settings is recording a shortcut. Most combos reach the page on
                # their own, but Windows keeps a few to itself before the webview
                # ever sees them (Alt+Space opens the window menu), so the combo
                # is reported from here, where every key is visible.
                captured = combo_label(self._pressed, name)
                if captured:
                    self.on_hotkey_captured(captured)
                return

            pressed = frozenset(self._pressed)
            open_binding = self._bindings.get("open_island")
            voice_binding = self._bindings.get("toggle_drawer")

            if self._shares_voice_binding():
                if voice_binding and voice_binding.matches(pressed):
                    self._arm_voice_hold(paired=True)
                    return
            else:
                if open_binding and open_binding.matches(pressed):
                    self._open_island()
                if voice_binding and voice_binding.matches(pressed):
                    self._arm_voice_hold(paired=False)

            for action, binding in self._bindings.items():
                if action in ("open_island", "toggle_drawer"):
                    continue
                if binding.matches(pressed):
                    self._start_action(action)

    def _completes_shortcut(self, name: str) -> bool:
        """True when a configured combination ends on the key just pressed."""
        if not name or name in MODIFIER_NAMES:
            # A modifiers-only binding (Ctrl + Shift) fires as soon as the last
            # modifier lands; swallowing that would break the modifier system
            # wide, and Windows has no system action on it anyway.
            return False
        pressed = self._pressed | {name}
        return any(
            binding.key == name and binding.modifiers.issubset(pressed)
            for binding in self._bindings.values()
        )

    def _win32_event_filter(self, msg: int, data: Any) -> bool:
        """Swallows a configured shortcut so nothing else on the system reacts.

        A global shortcut has to be invisible: without this, Alt+Space opens the
        focused window's system menu and Ctrl+Space types a space into it.
        pynput only offers a system-wide swallow, and a swallowed event never
        reaches our own callback either, so the flag is flipped for this one
        event: `_handler` posts the event to our callback first and reads the
        flag immediately after.

        shortcut: pynput's private `_suppress`; revisit if it grows per-event
        suppression. Only bound combinations are touched, and never injected
        keys, so dictation's own Ctrl+V still lands.
        """
        swallow = False
        if msg in _PRESS_MESSAGES or msg in _RELEASE_MESSAGES:
            flags = int(getattr(data, "flags", 0))
            if not flags & _KBDLLHOOKSTRUCT_INJECTED:
                name = key_from_vk(int(getattr(data, "vkCode", 0)))
                if msg in _PRESS_MESSAGES:
                    swallow = self._completes_shortcut(name)
                    if swallow:
                        self._swallowed.add(name)
                else:
                    swallow = name in self._swallowed
                    self._swallowed.discard(name)
        listener = self._listener
        if listener is not None:
            listener._suppress = swallow
        return True

    def _on_key_release(self, key: Any) -> None:
        name = key_name(key)
        with self._lock:
            self._pressed.discard(name)
            if self.suspended:
                return
            pressed = frozenset(self._pressed)

            # Releasing before the hold threshold is a tap. When the open and
            # voice shortcuts share a binding, that tap opens the island; when
            # they are separate, a voice tap does nothing.
            if self._voice_hold_pending:
                binding = self._bindings.get("toggle_drawer")
                if not binding or not binding.matches(pressed):
                    paired = self._voice_hold_paired
                    self._clear_voice_hold()
                    if paired:
                        self.on_open_island()

            for action in list(self._active):
                binding = self._bindings.get(action)
                if not binding or not binding.matches(pressed):
                    self._stop_action(action)

    def _process_dictation_release(self) -> None:
        self.on_voice_state("thinking", "Cleaning dictation...")
        audio = self._stop_recording_safe()
        if not stt_engine.is_available():
            self.on_error(STT_UNAVAILABLE_NOTICE)
            logger.warning("Dictation is unavailable: no local model or cloud STT key is configured.")
            self.on_voice_state("idle", "")
            return
        raw_text = stt_engine.transcribe(audio)
        if raw_text:
            cleaned = raw_text
            try:
                candidate = llm_router.clean_dictation(raw_text)
                if candidate:
                    cleaned = candidate
            except ModelNotConfiguredError:
                # Local dictation is still useful without an LLM.
                pass
            except Exception as exc:
                logger.warning("Dictation cleanup failed: %s", exc)
            clipboard_copy(cleaned)
            kb.send("ctrl+v")
            self.on_voice_state("idle", cleaned)
            return
        self.on_voice_state("idle", "")

    def _process_assistant_release(self) -> None:
        self.on_voice_state("thinking", "Thinking...")
        try:
            audio = self._stop_recording_safe()
            if not stt_engine.is_available():
                self.on_error(STT_UNAVAILABLE_NOTICE)
                logger.warning(
                    "Voice assistant is unavailable: Phonon-2 model or runtime is missing."
                )
                return
            query = stt_engine.transcribe(audio)
            if not query:
                return

            window_ctx = get_active_window_context()
            sid = session_manager.get_or_create_session(query)
            context = session_manager.build_session_context(sid, query)
            loadout = config_manager.get_tool_loadout()
            messages = build_assistant_messages(
                query,
                session_context=context,
                window_context=window_ctx,
                enabled_tool_groups=loadout["enabled_groups"],
                disabled_tools=loadout["disabled_tools"],
            )
            try:
                result = llm_router.chat_completion(
                    messages,
                    tools=get_openai_tool_schemas(),
                    session_id=sid,
                    loadout=loadout,
                )
                reply = result.get("content", "")
                if reply:
                    session_manager.commit_turn(
                        sid,
                        query,
                        reply,
                        tools_used=result.get("tool_calls_executed", []),
                    )
                    self.on_session_updated({
                        "session_id": sid,
                        "title": "Voice Session",
                        "turn": {
                            "user": query,
                            "ai": reply,
                            "tools_used": summarize_tool_calls(
                                result.get("tool_calls_executed", [])
                            ),
                        },
                        "reasoning": result.get("reasoning", ""),
                        "tools_used": result.get("tool_calls_executed", []),
                    })
                    if not tts_engine.is_available():
                        self.on_error(TTS_UNAVAILABLE_NOTICE)
                        logger.warning(
                            "Voice output is unavailable: no local TTS model or cloud key is configured."
                        )
                    else:
                        self.on_voice_state("speaking", reply)
                        try:
                            tts_engine.speak(reply, blocking=True)
                        except FileNotFoundError:
                            self.on_error(TTS_UNAVAILABLE_NOTICE)
                            logger.warning(
                                "Voice output is unavailable: the local TTS model is missing."
                            )
                        except Exception as exc:
                            self.on_error(TTS_FAILED_NOTICE)
                            logger.warning("Voice output failed: %s", exc)
            except ModelNotConfiguredError as exc:
                self.on_error(str(exc))
            except Exception as exc:
                logger.warning("Voice assistant failed: %s", exc)
        except Exception as exc:
            logger.warning("Voice assistant could not start: %s", exc)
        finally:
            # Always clear the pill, even when context capture, STT, or the
            # model call fails before the normal idle broadcast.
            self.on_voice_state("idle", "")

    def start(self) -> None:
        """Starts the keyboard and drag detector listeners."""
        if self._listener is not None:
            return
        self._listener = keyboard.Listener(
            on_press=self._on_key_press,
            on_release=self._on_key_release,
            win32_event_filter=self._win32_event_filter,
        )
        self._listener.daemon = True
        self._listener.start()
        self.drag_detector.start()
        # The wheel follows this saved per-user value, not a hardcoded key: a
        # stale config is the usual reason a drag "does nothing" on a new PC.
        logger.info(
            "Radial wheel modifier is %r (config hotkeys.radial_wheel_modifier)",
            self.drag_detector.modifier,
        )

    def stop(self) -> None:
        if self._listener:
            self._listener.stop()
            self._listener = None
        self.drag_detector.stop()
        with self._lock:
            self._clear_voice_hold()
            self._active.clear()
            self._pressed.clear()
            self._swallowed.clear()


# Global singleton instance
hotkey_manager = HotkeyManager()


def reload_hotkeys(new_hotkey_config: Optional[Dict[str, Any]] = None) -> None:
    """Called by config persistence to hot-swap bindings immediately."""
    hotkey_manager.reload(new_hotkey_config)
