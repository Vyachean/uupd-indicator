import { assert, requireValue } from "./assert.js";
import { activateMenuAction, captureStagePng, currentExtension, currentIndicator, disableExtension, settleShell, smokeCheckpoint, UUID, waitForIndicatorPresence } from "./shell-test-boundary.js";
import GLib from "gi://GLib";
import * as Scripting from "resource:///org/gnome/shell/ui/scripting.js";

const title = "Uupd Activity Indicator";
const output = requireValue(GLib.getenv("SCREENSHOT_CAPTURE_DIR"), "SCREENSHOT_CAPTURE_DIR is required");
const out = (name: string) => GLib.build_filenamev([output, name]);

function snapshot(serviceActiveState: string, deployment: "clean" | "reboot-required") {
  const extension = requireValue(currentExtension(), "Extension unavailable");
  const state = requireValue(extension._state, "State store unavailable");
  state.setSystemdState({
    timerActiveState: "active", timerUnitFileState: "enabled", serviceActiveState,
  });
  state.updateDeploymentStatus({
    status: deployment, source: deployment === "clean" ? null : "rpm-ostree", checkedAt: 1,
    ...(deployment === "reboot-required" ? { details: { currentVersion: "45.1", pendingVersion: "45.2", pendingId: "demo" } } : {}),
  });
}

function assertScenario(indicator: NonNullable<ReturnType<typeof currentIndicator>>, service: string, deployment: "clean" | "reboot-required") {
  const extension = requireValue(currentExtension(), "Extension unavailable");
  const state = requireValue(extension._state, "State store unavailable");
  assert(state.getState().serviceActiveState === service, `Expected service state ${service}`);
  assert(state.getState().deploymentStatus === deployment, `Expected deployment state ${deployment}`);
  if (indicator.menu.isOpen) {
    const visibleRows = Object.values(indicator._rows).filter(row => row?.item.visible);
    assert(visibleRows.length > 0, "Expected visible popup state rows");
    assert(visibleRows.some(row => row?.label.text.length > 0), "Expected popup labels");
  }
}

async function shot(name: string) {
  await settleShell();
  await captureStagePng(out(name));
  smokeCheckpoint(`Captured ${name}`);
}

export async function run() {
  smokeCheckpoint("Starting rendered screenshot capture");
  await waitForIndicatorPresence(true);
  const extension = requireValue(currentExtension(), "Extension unavailable");
  const settings = requireValue(extension._settings, "Settings unavailable");
  settings.set_boolean("notify-events", false);
  settings.set_boolean("show-reboot-required", true);
  settings.set_string("visibility-mode", "auto");
  snapshot("active", "clean");
  assertScenario(requireValue(currentIndicator(), "Indicator unavailable"), "active", "clean");
  await shot("running-indicator.png");
  const indicator = requireValue(currentIndicator(), "Indicator unavailable");
  indicator.menu.open();
  assertScenario(indicator, "active", "clean");
  await shot("running-popup.png");
  indicator.menu.close();

  snapshot("inactive", "reboot-required");
  assertScenario(indicator, "inactive", "reboot-required");
  await shot("restart-required-indicator.png");
  indicator.menu.open();
  assertScenario(indicator, "inactive", "reboot-required");
  await shot("restart-required-popup.png");
  indicator.menu.close();

  snapshot("failed", "clean");
  indicator.menu.open();
  assertScenario(indicator, "failed", "clean");
  await shot("failed-popup.png");
  indicator.menu.close();

  settings.set_string("visibility-mode", "always");
  snapshot("inactive", "clean");
  await shot("always-idle-indicator.png");
  activateMenuAction(indicator._preferencesItem);
  let prefs = null;
  for (let i = 0; i < 60; i++) {
    await Scripting.sleep(100);
    prefs = global.get_window_actors().map(actor => actor.meta_window).find(window => window?.get_title() === title) ?? null;
    if (prefs) break;
  }
  const preferences = requireValue(prefs, "Preferences window did not map; cannot capture preferences");
  await Scripting.sleep(500);
  await shot("preferences.png");
  preferences.delete(global.get_current_time());
  disableExtension();
  await waitForIndicatorPresence(false);
}

export function finish() { console.info(`${UUID} screenshot capture finished`); }
