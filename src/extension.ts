/*
 * License: GPLv3
 * Authors:
 *  Universal Blue Contributors
 * Based on: Vanilla OS On-going Update Check
 * Copyright 2023 Vanilla OS Contributors <https://github.com/vanilla-os/>
 * See NOTICE for upstream and source references.
 * Copyright: 2025
 */

import type Gio from "gi://Gio";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import { UupdIndicator } from "./lib/indicator.js";
import { SETTINGS_SCHEMA_ID, readLastSuccessfulRun, connectRunHistory } from "./lib/settings.js";
import { SystemdUupdStateProvider } from "./lib/systemdProvider.js";
import { connectUpdateNotifications } from "./lib/notifications.js";
import { IndicatorStateStore } from "./lib/state.js";
import { createDeploymentStatusCoordinator } from "./lib/deploymentStatusCoordinator.js";

export default class UupdIndicatorExtension extends Extension {
  private _settings: Gio.Settings | null = null;
  private _provider: SystemdUupdStateProvider | null = null;
  private _state: IndicatorStateStore | null = null;
  private _deploymentCoordinator: { destroy(): void; refresh(): void } | null = null;
  private _disconnectHistory: (() => void) | null = null;
  private _disconnectNotifications: (() => void) | null = null;
  private _indicator: InstanceType<typeof UupdIndicator> | null = null;

  override enable(): void {
    try {
      this._settings = this.getSettings(SETTINGS_SCHEMA_ID);
      const store = new IndicatorStateStore(readLastSuccessfulRun(this._settings));
      this._state = store;
      this._disconnectHistory = connectRunHistory(store, this._settings);
      this._disconnectNotifications = connectUpdateNotifications(store, this._settings, event => {
        if (event === "failed")
          Main.notify(this.gettext("Automatic update failed"), this.gettext("Check the update indicator for details."));
        else {
          // Main.notify() creates a transient banner that expires from the
          // notification center. Retain restart reminders in the normal system
          // source without bypassing Shell notification policy.
          const source = MessageTray.getSystemSource();
          source.addNotification(new MessageTray.Notification({
            source,
            title: this.gettext("Restart required"),
            body: this.gettext("Restart to boot into the prepared system deployment."),
            isTransient: false,
          }));
        }
      });
      const provider = new SystemdUupdStateProvider(store);
      this._provider = provider;
      this._deploymentCoordinator = createDeploymentStatusCoordinator(store);
      this._indicator = new UupdIndicator(0.0, "Uupd Activity Indicator");
      this._indicator.setOpenPreferences(() => this.openPreferences());
      this._indicator.setDeploymentRefresh(() => this._deploymentCoordinator?.refresh());
      this._indicator.setSettings(this._settings);
      this._indicator.setStateStore(store);
      Main.panel.addToStatusArea(this.uuid, this._indicator);
      provider.start();
    } catch (error) {
      this.disable();
      throw error;
    }
  }

  override disable(): void {
    this._disconnectHistory?.();
    this._disconnectHistory = null;
    this._disconnectNotifications?.();
    this._disconnectNotifications = null;
    this._deploymentCoordinator?.destroy();
    this._deploymentCoordinator = null;
    // GNOME 51 Panel._onMenuSet tracks its open-state callback against the
    // long-lived panel. PopupMenu.destroy does not untrack that callback,
    // which retains the menu and its source indicator in SignalManager.
    const indicator = this._indicator;
    if (indicator && Main.panel.statusArea[this.uuid] === indicator && indicator.menu instanceof PopupMenu.PopupMenu) {
      // Close while the panel callback is still connected, so its banner
      // blocking state and the menu manager are restored before disconnecting.
      // PanelMenu.Button.vfunc_hide closes without animation in GNOME 51.
      // Use the common typed close() signature for the fallback.
      indicator.hide();
      indicator.menu.close();
      indicator.menu.disconnectObject(Main.panel);
    }
    indicator?.destroy();
    this._indicator = null;
    this._provider?.destroy();
    this._provider = null;
    this._state = null;
    this._settings = null;
  }
}
