import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Meta from "gi://Meta";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";
import type { IndicatorStateStore } from "../src/lib/state.js";
import { requireValue } from "./assert.js";

export const UUID = "uupd-indicator@vyachean.github.io";

type Store = Pick<IndicatorStateStore, "setSystemdState" | "updateDeploymentStatus" | "getState" | "subscribe">;
export type Coordinator = { destroy(): void; refresh(): void };
type Action = { visible: boolean; activate(event: Clutter.Event | null): void };
type Row = { item: { visible: boolean }; label: { text: string }; value: { text: string } };
type Rows = Record<string, Row | undefined>;
export interface TestIndicator {
  visible: boolean;
  menu: { open(): void; close(): void; isOpen: boolean };
  _icon: St.Icon;
  _rows: Rows;
  _preferencesItem: Action;
  _dismissItem: Action;
  _destroyed: boolean;
  _iconAnimation: number | null;
  _elapsedTimer: number;
  _menuSignalId: number;
  _shellSettingsSignalIds: number[];
  _preferencesSignalId: number;
  _unsubscribeState: (() => void) | null;
  _settingsChangedId: number;
  _settingsShowRebootRequiredChangedId: number;
}
export interface TestProvider {
  destroy(): void;
  _destroyed: boolean;
  _initCancellable: Gio.Cancellable | null;
  _signalIds: number[];
  _watchId: number;
  _retryId: number;
  _bus: Gio.DBusConnection | null;
}
export interface TestExtension {
  disable(): void;
  _provider: TestProvider | null;
  _state: Store | null;
  _settings: Gio.Settings | null;
  _deploymentCoordinator: Coordinator | null;
  _indicator: TestIndicator | null;
  _disconnectHistory: (() => void) | null;
  _disconnectNotifications: (() => void) | null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function nullable<T>(value: unknown, check: (value: unknown) => value is T): value is T | null {
  return value === null || check(value);
}
function number(value: unknown): value is number { return typeof value === "number"; }
function callback(value: unknown): value is () => void { return typeof value === "function"; }
function numberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(number);
}
function action(value: unknown): value is Action {
  return record(value) && typeof value.visible === "boolean" && typeof value.activate === "function";
}
function textLabel(value: unknown): value is { text: string } {
  return record(value) && typeof value.text === "string";
}
function row(value: unknown): value is Row {
  return record(value) && record(value.item) && typeof value.item.visible === "boolean"
    && textLabel(value.label) && textLabel(value.value);
}
function rows(value: unknown): value is Rows {
  return record(value) && Object.values(value).every(row);
}
function menu(value: unknown): value is TestIndicator["menu"] {
  return record(value) && typeof value.open === "function" && typeof value.close === "function"
    && typeof value.isOpen === "boolean";
}
function indicator(value: unknown): value is TestIndicator {
  return record(value) && typeof value.visible === "boolean" && menu(value.menu)
    && value._icon instanceof St.Icon && rows(value._rows) && action(value._preferencesItem)
    && action(value._dismissItem) && typeof value._destroyed === "boolean"
    && nullable(value._iconAnimation, number) && number(value._elapsedTimer)
    && number(value._menuSignalId) && numberArray(value._shellSettingsSignalIds)
    && number(value._preferencesSignalId) && nullable(value._unsubscribeState, callback)
    && number(value._settingsChangedId) && number(value._settingsShowRebootRequiredChangedId);
}
function provider(value: unknown): value is TestProvider {
  return record(value) && typeof value.destroy === "function" && typeof value._destroyed === "boolean"
    && (value._initCancellable === null || value._initCancellable instanceof Gio.Cancellable)
    && numberArray(value._signalIds) && number(value._watchId) && number(value._retryId)
    && (value._bus === null || value._bus instanceof Gio.DBusConnection);
}
function store(value: unknown): value is Store {
  return record(value) && typeof value.setSystemdState === "function"
    && typeof value.updateDeploymentStatus === "function"
    && typeof value.getState === "function" && typeof value.subscribe === "function";
}
function coordinator(value: unknown): value is Coordinator {
  return record(value) && typeof value.destroy === "function" && typeof value.refresh === "function";
}
function extension(value: unknown): value is TestExtension {
  return record(value) && typeof value.disable === "function" && nullable(value._provider, provider)
    && nullable(value._state, store) && (value._settings === null || value._settings instanceof Gio.Settings)
    && nullable(value._deploymentCoordinator, coordinator) && nullable(value._indicator, indicator)
    && nullable(value._disconnectHistory, callback) && nullable(value._disconnectNotifications, callback);
}

// Validate the runtime shape without copying objects: lifecycle probes must
// observe the actual extension instance and detect retention after disable.
export function currentIndicator(): TestIndicator | null {
  const candidate: unknown = Main.panel.statusArea[UUID];
  if (candidate === null || candidate === undefined)
    return null;
  if (!indicator(candidate))
    throw new Error("Unexpected indicator test interface");
  return candidate;
}
export function currentExtension(): TestExtension | null {
  const found: unknown = Main.extensionManager.lookup(UUID);
  if (found === null || found === undefined)
    return null;
  const candidate = record(found) ? found.stateObj ?? found : found;
  if (!extension(candidate))
    throw new Error("Unexpected extension test interface");
  return candidate;
}
export function getRow(indicatorValue: TestIndicator, name: string): Row {
  return requireValue(indicatorValue._rows[name], "Expected popup row " + name);
}
function thenable(value: unknown): boolean {
  return record(value) && typeof value.then === "function";
}
export function enableExtension(): void {
  const result: unknown = Main.extensionManager.enableExtension(UUID);
  if (result === false)
    throw new Error("GNOME refused to enable extension");
  if (thenable(result))
    throw new Error("Expected synchronous GNOME Shell enableExtension()");
}
export function disableExtension(): void {
  const result: unknown = Main.extensionManager.disableExtension(UUID);
  if (result === false)
    throw new Error("GNOME refused to disable extension");
  if (thenable(result))
    throw new Error("Expected synchronous GNOME Shell disableExtension()");
}

/** Mark success only after the async scenario has reached its last assertion. */
export function markSmokeCompleted(): void {
  const path = requireValue(GLib.getenv("UUPD_SMOKE_COMPLETION"), "Smoke completion path is missing");
  if (!GLib.file_set_contents(path, "completed\n"))
    throw new Error("Could not record smoke completion");
}

export function smokeCheckpoint(message: string): void {
  const path = requireValue(GLib.getenv("UUPD_SMOKE_PROGRESS"), "Smoke progress path is missing");
  if (!GLib.file_set_contents(path, message))
    throw new Error("Could not record smoke progress");
  console.info(message);
}

// A continuously animated Shell need not become idle. Let the event loop
// dispatch state changes without requiring the compositor to reach leisure.
export async function settleShell(): Promise<void> {
  await Scripting.sleep(50);
}

/** Capture the compositor's rendered stage through GNOME Shell's screenshot service. */
export async function captureStagePng(path: string): Promise<void> {
  const result = await new Promise<GLib.Variant>((resolve, reject) => {
    Gio.DBus.session.call(
      "org.gnome.Shell", "/org/gnome/Shell",
      "org.gnome.Shell.Screenshot", "Screenshot",
      new GLib.Variant("(bbs)", [false, false, path]),
      new GLib.VariantType("(bs)"), Gio.DBusCallFlags.NONE, 15000, null,
      (connection, asyncResult) => {
        try {
          resolve(requireValue(connection, "Session bus unavailable").call_finish(asyncResult));
        } catch (error) {
          reject(error);
        }
      },
    );
  });
  const unpacked: unknown = result.deep_unpack();
  if (!Array.isArray(unpacked) || typeof unpacked[0] !== "boolean" || typeof unpacked[1] !== "string")
    throw new Error("Shell screenshot service returned an invalid result");
  const success = unpacked[0];
  const filename = unpacked[1];
  if (!success)
    throw new Error(`Shell screenshot service failed for ${path} (reported ${filename})`);
  const file = Gio.File.new_for_path(filename || path);
  const info = file.query_info("standard::size", Gio.FileQueryInfoFlags.NONE, null);
  if (info.get_size() < 8)
    throw new Error(`Shell screenshot produced an empty PNG: ${filename || path}`);
}

/** Capture a UI actor's on-screen bounds through the Shell screenshot service. */
export async function captureActorPng(actor: Clutter.Actor, path: string): Promise<{ width: number; height: number }> {
  const [x, y] = actor.get_transformed_position();
  const [width, height] = actor.get_transformed_size();
  const bounds = {
    x: Math.floor(x), y: Math.floor(y),
    width: Math.ceil(width), height: Math.ceil(height),
  };
  if (bounds.width < 1 || bounds.height < 1)
    throw new Error(`Cannot capture unmapped or zero-sized actor: ${bounds.width}x${bounds.height}`);
  await captureScreenshotArea(bounds, path);
  return { width: bounds.width, height: bounds.height };
}

export async function captureWindowPng(window: Meta.Window, path: string): Promise<{ width: number; height: number }> {
  const rect = window.get_frame_rect();
  const bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  if (bounds.width < 1 || bounds.height < 1)
    throw new Error(`Cannot capture unmapped or zero-sized window: ${bounds.width}x${bounds.height}`);
  await captureScreenshotArea(bounds, path);
  return { width: bounds.width, height: bounds.height };
}

async function captureScreenshotArea(
  bounds: { x: number; y: number; width: number; height: number }, path: string,
): Promise<void> {
  const result = await new Promise<GLib.Variant>((resolve, reject) => {
    Gio.DBus.session.call(
      "org.gnome.Shell", "/org/gnome/Shell",
      "org.gnome.Shell.Screenshot", "ScreenshotArea",
      new GLib.Variant("(iiiibs)", [bounds.x, bounds.y, bounds.width, bounds.height, false, path]),
      new GLib.VariantType("(bs)"), Gio.DBusCallFlags.NONE, 15000, null,
      (connection, asyncResult) => {
        try { resolve(requireValue(connection, "Session bus unavailable").call_finish(asyncResult)); }
        catch (error) { reject(error); }
      },
    );
  });
  const unpacked: unknown = result.deep_unpack();
  if (!Array.isArray(unpacked) || unpacked[0] !== true)
    throw new Error(`Shell ScreenshotArea failed for ${path}: ${String(Array.isArray(unpacked) ? unpacked[1] : unpacked)}`);
}

export async function waitForIndicatorPresence(present: boolean): Promise<void> {
  smokeCheckpoint(present ? "Waiting for enabled indicator" : "Waiting for removed indicator");
  for (let attempt = 0; attempt < 100; attempt++) {
    if (Boolean(Main.panel.statusArea[UUID]) === present)
      return;
    await Scripting.sleep(100);
  }
  throw new Error(present ? "Indicator did not appear" : "Indicator did not disappear");
}

/** Programmatic activation has no input event; both actions ignore the event. */
export function activateMenuAction(item: Action): void {
  item.activate(Clutter.get_current_event());
}
