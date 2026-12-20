import type Gio from "gi://Gio";
import St from "gi://St";
import GObject from "gi://GObject";
import GLib from "gi://GLib";
import Clutter from "gi://Clutter";

import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";

import {
  formatElapsedDuration,
  formatTimestamp,
} from "./formatting.js";
import {
  getShowRebootRequired,
  getVisibilityMode,
} from "./settings.js";
import {
  createInitialState,
  deriveIndicatorState,
  type ExtensionState,
  type DerivedIndicatorState,
  type IndicatorStateStore,
  type IndicatorMode,
} from "./state.js";

function formatServiceStateLabel(activeState: string | null, subState: string | null): string {
  if (!activeState)
    return _("Unknown");

  const labels: Record<string, string> = {
    active: _("Active"),
    activating: _("Activating"),
    inactive: _("Inactive"),
    failed: _("Failed"),
    deactivating: _("Stopping"),
    maintenance: _("Maintenance"),
    reloading: _("Reloading"),
  };
  const label = labels[activeState] ?? activeState;
  return subState ? `${label} (${subState})` : label;
}

function formatAutomaticUpdates(state: ExtensionState, derivedState: DerivedIndicatorState): string {
  if (!state.timerUnitFileState)
    return _("Unknown");
  if (derivedState.timerEnabled) {
    if (!state.timerActiveState)
      return _("Enabled, runtime status unknown");
    if (state.timerActiveState === "inactive" || state.timerActiveState === "failed")
      return _("Enabled, not running");
    return _("Enabled");
  }
  return state.timerActiveState === "active" ? _("Disabled, currently running") : _("Disabled");
}

function createValueRow() {
  const item = new PopupMenu.PopupBaseMenuItem({
    reactive: false,
    can_focus: false,
  });
  const box = new St.BoxLayout({
    orientation: Clutter.Orientation.HORIZONTAL,
    x_expand: true,
    y_align: Clutter.ActorAlign.CENTER,
  });
  const label = new St.Label({
    x_expand: true,
    style_class: "popup-menu-item",
  });
  const value = new St.Label({
    style_class: "popup-menu-item",
    x_align: Clutter.ActorAlign.END,
  });

  label.clutter_text.set_x_expand(true);
  value.clutter_text.set_x_align(Clutter.ActorAlign.END);

  box.add_child(label);
  box.add_child(value);
  item.add_child(box);

  return { item, label, value };
}

function createTextRow() {
  const item = new PopupMenu.PopupBaseMenuItem({
    reactive: false,
    can_focus: false,
  });
  const label = new St.Label({
    style_class: "popup-menu-item",
    x_expand: true,
  });

  item.add_child(label);

  return { item, label };
}

type ValueRow = ReturnType<typeof createValueRow>;
type PopupRows = {
  state: ValueRow;
  status: ValueRow;
  elapsed: ValueRow;
  automaticUpdates: ValueRow;
  nextCheck: ValueRow;
  serviceResult: ValueRow;
  exitStatus: ValueRow;
  lastRun: ValueRow;
  source: ValueRow;
  lastChecked: ValueRow;
  currentVersion: ValueRow;
  pendingVersion: ValueRow;
  lastSuccessfulRun: ValueRow;
};

export const UupdIndicator = GObject.registerClass(
  {
    GTypeName: "UupdIndicator",
  },
  class UupdIndicator extends PanelMenu.Button {
    declare private _destroyed: boolean;
    declare private _store: IndicatorStateStore | null;
    declare private _unsubscribeState: (() => void) | null;
    declare private _settings: Gio.Settings | null;
    declare private _settingsChangedId: number;
    declare private _settingsShowRebootRequiredChangedId: number;
    declare private _dismissItemActivateId: number;
    declare private _preferencesItem: PopupMenu.PopupMenuItem;
    declare private _preferencesSignalId: number;
    declare private _pulseDirection: number;
    declare private _iconAnimation: number | null;
    declare private _elapsedTimer: number;
    declare private _renderedMode: IndicatorMode | null;
    declare private _menuSignalId: number;
    declare private _refreshDeployment: (() => void) | null;
    declare private _shellSettings: St.Settings;
    declare private _shellSettingsSignalIds: number[];
    declare private _dismissedFailedState: boolean;
    declare private _lastObservedServiceState: string | null;
    declare private _icon: St.Icon;
    declare private _titleItem: PopupMenu.PopupMenuItem;
    declare private _rows: PopupRows;
    declare private _hintRow: ReturnType<typeof createTextRow>;
    declare private _dismissItem: PopupMenu.PopupMenuItem;

    // PanelMenu.Button in GNOME 51 still exposes the legacy alignment/name/menu
    // initializer; its typed constructor props do not describe this extension's
    // established positional call. Keep _init and forward the supported form.
    override _init(
      optionsOrAlignment: Partial<PanelMenu.Button.ConstructorProps> | number = 0.0,
      nameText = _("Uupd Activity Indicator"),
      dontCreateMenu = false,
    ): void {
      if (typeof optionsOrAlignment === "number")
        super._init(optionsOrAlignment, nameText, dontCreateMenu);
      else
        super._init(0.0, _("Uupd Activity Indicator"));
      this._destroyed = false;
      this._store = null;
      this._unsubscribeState = null;
      this._settings = null;
      this._settingsChangedId = 0;
      this._settingsShowRebootRequiredChangedId = 0;
      this._dismissItemActivateId = 0;
      this._preferencesSignalId = 0;
      this._pulseDirection = -1;
      this._iconAnimation = null;
      this._elapsedTimer = 0;
      this._renderedMode = null;
      this._menuSignalId = 0;
      this._refreshDeployment = null;
      this._shellSettings = St.Settings.get();
      this._shellSettingsSignalIds = [];
      this._dismissedFailedState = false;
      this._lastObservedServiceState = null;

      this._icon = new St.Icon({
        icon_name: "folder-download-symbolic",
        style_class: "system-status-icon",
      });
      this.add_child(this._icon);

      this._titleItem = new PopupMenu.PopupMenuItem("", {
        reactive: false,
        can_focus: false,
      });
      this._titleItem.setSensitive(false);
      const menu = this.menu;
      if (!(menu instanceof PopupMenu.PopupMenu))
        throw new Error("UupdIndicator requires a popup menu");
      menu.addMenuItem(this._titleItem);

      menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

      this._rows = {
        state: createValueRow(),
        status: createValueRow(),
        elapsed: createValueRow(),
        automaticUpdates: createValueRow(),
        nextCheck: createValueRow(),
        serviceResult: createValueRow(),
        exitStatus: createValueRow(),
        lastRun: createValueRow(),
        source: createValueRow(),
        lastChecked: createValueRow(),
        currentVersion: createValueRow(),
        pendingVersion: createValueRow(),
        lastSuccessfulRun: createValueRow(),
      };

      for (const row of Object.values(this._rows)) {
        row.item.setSensitive(false);
        menu.addMenuItem(row.item);
      }

      this._hintRow = createTextRow();
      this._hintRow.item.setSensitive(false);
      menu.addMenuItem(this._hintRow.item);

      this._dismissItem = new PopupMenu.PopupMenuItem(_("Dismiss"));
      menu.addMenuItem(this._dismissItem);
      menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      this._preferencesItem = new PopupMenu.PopupMenuItem(_("Preferences"));
      menu.addMenuItem(this._preferencesItem);

      this.hide();

      // These handlers are held by the shared shell settings singleton, so register
      // them only after construction has finished and always disconnect them below.
      this._shellSettingsSignalIds.push(this._shellSettings.connect(
        "notify::enable-animations",
        () => this._updateIndicatorState(),
      ));
      try {
        this._shellSettingsSignalIds.push(this._shellSettings.connect(
          "notify::reduced-motion",
          () => this._updateIndicatorState(),
        ));
        this._menuSignalId = menu.connect("open-state-changed", (_menu, open: boolean) => {
          if (open) {
            this._refreshDeployment?.();
            this._updateIndicatorState();
          }
          this._syncElapsedTimer();
        });
        this._dismissItemActivateId = this._dismissItem.connect("activate", () => {
          this._dismissedFailedState = true;
          this._updateIndicatorState();
        });
      } catch (error) {
        for (const signalId of this._shellSettingsSignalIds)
          this._shellSettings.disconnect(signalId);
        this._shellSettingsSignalIds = [];
        throw error;
      }
    }

    setOpenPreferences(callback: () => void): void {
      if (this._preferencesSignalId)
        this._preferencesItem.disconnect(this._preferencesSignalId);
      this._preferencesSignalId = this._preferencesItem.connect("activate", callback);
    }

    setDeploymentRefresh(callback: () => void): void {
      this._refreshDeployment = callback;
    }

    private _syncElapsedTimer(): void {
      const running = !this._destroyed && this.menu instanceof PopupMenu.PopupMenu && this.menu.isOpen
        && this._renderedMode === "updating";
      if (!running && this._elapsedTimer) {
        GLib.source_remove(this._elapsedTimer);
        this._elapsedTimer = 0;
      } else if (running && !this._elapsedTimer) {
        this._elapsedTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
          const state = this._store?.getState();
          this._setRowVisible(this._rows.elapsed, _("Elapsed"),
            formatElapsedDuration(state?.serviceInactiveExitTimestampMonotonic ?? null));
          return GLib.SOURCE_CONTINUE;
        });
      }
    }

    setSettings(settings: Gio.Settings): void {
      if (this._settingsChangedId)
        this._settings?.disconnect(this._settingsChangedId);
      if (this._settingsShowRebootRequiredChangedId)
        this._settings?.disconnect(this._settingsShowRebootRequiredChangedId);
      this._settings = settings;

      this._settingsChangedId = this._settings.connect(
        "changed::visibility-mode",
        () => this._updateIndicatorState()
      );
      this._settingsShowRebootRequiredChangedId = this._settings.connect(
        "changed::show-reboot-required",
        () => this._updateIndicatorState()
      );
      this._updateIndicatorState();
    }

    setStateStore(store: IndicatorStateStore): void {
      this._unsubscribeState?.();
      this._store = store;
      this._unsubscribeState = store.subscribe(() => this._updateIndicatorState());
      this._updateIndicatorState();
    }

    _startIconAnimation(): void {
      if (this._destroyed || this._iconAnimation || !this._animationsEnabled())
        return;

      // One compositor-driven easing transition per half-cycle instead of
      // continuously restarting short transitions at 80 ms intervals.
      const halfCycleMs = 1600;
      const animate = (): void => {
        const opacity = this._pulseDirection < 0 ? 100 : 255;
        this._pulseDirection *= -1;
        this._icon.ease({
          opacity,
          duration: halfCycleMs,
          mode: Clutter.AnimationMode.LINEAR,
        });
      };
      animate();
      this._iconAnimation = GLib.timeout_add(GLib.PRIORITY_DEFAULT, halfCycleMs, () => {
        if (this._destroyed)
          return GLib.SOURCE_REMOVE;
        animate();
        return GLib.SOURCE_CONTINUE;
      });
    }

    _animationsEnabled(): boolean {
      return this._shellSettings.enable_animations
        && this._shellSettings.reduced_motion !== St.ReducedMotion.REDUCE;
    }

    _stopIconAnimation() {
      const wasAnimating = this._iconAnimation !== null;
      if (this._iconAnimation) {
        GLib.source_remove(this._iconAnimation);
        this._iconAnimation = null;
      }

      if (!this._destroyed) {
        if (wasAnimating || this._icon.opacity !== 255) {
          this._icon.remove_all_transitions();
          this._icon.opacity = 255;
        }
        this._pulseDirection = -1;
      }
    }

    _setRowVisible(row: ValueRow, label: string, value: string | number | null | undefined): void {
      const visible = value !== null && value !== undefined && value !== "";
      const fullText = visible ? String(value) : "";
      const bounded = row === this._rows.currentVersion || row === this._rows.pendingVersion;
      const text = bounded && fullText.length > 48 ? `${fullText.slice(0, 47)}…` : fullText;
      if (bounded && row.value.accessible_name !== fullText)
        row.value.accessible_name = fullText;
      if (row.label.text !== label)
        row.label.text = label;
      if (row.value.text !== text)
        row.value.text = text;
      if (row.item.visible !== visible)
        row.item.visible = visible;
    }

    _hideAllPopupRows() {
      for (const row of Object.values(this._rows))
        row.item.visible = false;

      this._hintRow.item.visible = false;
      this._hintRow.label.text = "";
      this._dismissItem.visible = false;
    }

    _updateIdlePopup(state: ExtensionState, derivedState: DerivedIndicatorState): void {
      const { status, automaticUpdates, nextCheck } = this._rows;

      this._titleItem.label.text = _("Uupd Activity Indicator");
      const statusLabel = derivedState.mode === "timer-failed" ? _("Update timer failed")
        : derivedState.mode === "unavailable" ? _("Update service unavailable")
        : derivedState.mode === "unknown" ? _("Status unknown")
        : derivedState.serviceFailed ? _("Previous update failed (dismissed)")
        : derivedState.mode === "disabled" ? _("Automatic updates disabled")
        : state.timerActiveState === "inactive" ? _("Update timer stopped") : _("Idle");
      this._setRowVisible(status, _("Status"), statusLabel);
      this._setRowVisible(
        automaticUpdates,
        _("Automatic updates"),
        formatAutomaticUpdates(state, derivedState)
      );
      this._setRowVisible(
        nextCheck,
        _("Next check"),
        formatTimestamp(state.timerNextElapseUSecRealtime)
      );
    }

    _updateRebootRequiredPopup(state: ExtensionState): void {
      const { status, source, lastChecked } = this._rows;

      this._titleItem.label.text = _("Restart required");
      this._setRowVisible(status, _("Status"), _("Restart required to apply system update"));
      this._setRowVisible(source, _("Source"), state.deploymentStatusSource);
      this._setRowVisible(lastChecked, _("Last checked"), formatTimestamp(state.deploymentStatusCheckedAt
        ? state.deploymentStatusCheckedAt * 1000 : null));
    }

    _updateUpdatingPopup(state: ExtensionState, derivedState: DerivedIndicatorState): void {
      const { status, elapsed, automaticUpdates } = this._rows;

      this._titleItem.label.text = _("System update in progress");
      this._setRowVisible(
        status,
        _("Status"),
        _("Updating")
      );
      this._setRowVisible(
        elapsed,
        _("Elapsed"),
        formatElapsedDuration(state.serviceInactiveExitTimestampMonotonic)
      );
      this._setRowVisible(
        automaticUpdates,
        _("Automatic updates"),
        formatAutomaticUpdates(state, derivedState)
      );
    }

    _updateFailedPopup(state: ExtensionState): void {
      const { state: serviceState, serviceResult, exitStatus, lastRun } = this._rows;

      this._titleItem.label.text = _("Automatic update failed");
      this._setRowVisible(
        serviceState,
        _("State"),
        formatServiceStateLabel(state.serviceActiveState, state.serviceSubState)
      );
      this._setRowVisible(serviceResult, _("Service result"), state.serviceResult);
      this._setRowVisible(
        exitStatus,
        _("Exit status"),
        state.serviceExecMainStatus !== null ? state.serviceExecMainStatus : null
      );
      this._setRowVisible(
        lastRun,
        _("Last run"),
        formatTimestamp(state.serviceInactiveEnterTimestamp)
      );

      this._hintRow.item.visible = true;
      this._hintRow.label.text = _("Check `journalctl -u uupd.service` for details.");
      this._dismissItem.visible = true;
    }

    _updatePopup(state: ExtensionState, derivedState: DerivedIndicatorState): void {
      if (this._renderedMode !== derivedState.mode) {
        this._hideAllPopupRows();
        this._renderedMode = derivedState.mode;
      }

      if (derivedState.mode === "failed") {
        this._updateFailedPopup(state);
        return;
      }

      if (derivedState.mode === "updating") {
        this._updateUpdatingPopup(state, derivedState);
        return;
      }

      if (derivedState.mode === "reboot-required") {
        this._updateRebootRequiredPopup(state);
        return;
      }

      this._updateIdlePopup(state, derivedState);
    }

    _updateSessionSignals(state: ExtensionState): void {
      const currentState = state.serviceActiveState;
      const previousState = this._lastObservedServiceState;

      if (previousState !== null && previousState !== currentState)
        this._dismissedFailedState = false;

      this._lastObservedServiceState = currentState;
    }

    _updateIndicatorState(): void {
      if (this._destroyed)
        return;

      const state = this._store?.getState() ?? createInitialState();
      this._updateSessionSignals(state);

      const derivedState = deriveIndicatorState(state, {
        failureDismissed: this._dismissedFailedState,
        showRebootRequired: getShowRebootRequired(this._settings),
        visibilityMode: getVisibilityMode(this._settings),
      });

      if (this._icon.icon_name !== derivedState.iconName)
        this._icon.icon_name = derivedState.iconName;
      this._updatePopup(state, derivedState);
      this._setRowVisible(this._rows.currentVersion, _("Current version"), state.deploymentDetails.currentVersion);
      this._setRowVisible(this._rows.pendingVersion, _("Next boot version"),
        getShowRebootRequired(this._settings) && state.deploymentStatus === "reboot-required"
          ? state.deploymentDetails.pendingVersion : null);
      this._setRowVisible(this._rows.lastSuccessfulRun, _("Last successful run"), formatTimestamp(state.lastSuccessfulRunAt));
      this._syncElapsedTimer();

      if (!derivedState.visible) {
        this._stopIconAnimation();
        this.hide();
        return;
      }

      this.show();

      if (derivedState.pulsing && this._animationsEnabled())
        this._startIconAnimation();
      else
        this._stopIconAnimation();
    }

    override destroy(): void {
      if (this._destroyed)
        return;

      this._destroyed = true;
      this._syncElapsedTimer();
      if (this._menuSignalId)
        this.menu.disconnect(this._menuSignalId);
      this._menuSignalId = 0;
      this._refreshDeployment = null;
      this._stopIconAnimation();
      // The destroyed guard in _stopIconAnimation avoids actor access during
      // teardown; explicitly stop the live icon transition before super.destroy.
      this._icon.remove_all_transitions();

      this._unsubscribeState?.();
      this._unsubscribeState = null;

      if (this._settingsChangedId && this._settings) {
        this._settings.disconnect(this._settingsChangedId);
        this._settingsChangedId = 0;
      }

      if (this._settingsShowRebootRequiredChangedId && this._settings) {
        this._settings.disconnect(this._settingsShowRebootRequiredChangedId);
        this._settingsShowRebootRequiredChangedId = 0;
      }

      for (const signalId of this._shellSettingsSignalIds)
        this._shellSettings.disconnect(signalId);
      this._shellSettingsSignalIds = [];
      if (this._dismissItemActivateId) {
        this._dismissItem.disconnect(this._dismissItemActivateId);
        this._dismissItemActivateId = 0;
      }

      if (this._preferencesSignalId)
        this._preferencesItem.disconnect(this._preferencesSignalId);
      this._preferencesSignalId = 0;
      this._store = null;
      this._settings = null;
      super.destroy();
    }
  }
);
