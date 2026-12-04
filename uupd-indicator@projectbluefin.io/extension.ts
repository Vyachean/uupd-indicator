/*
 * License: GPLv3
 * Authors:
 *  Universal Blue Contributors
 * Based on: Vanilla OS On-going Update Check
 * Copyright 2023 Vanilla OS Contributors <https://github.com/vanilla-os/>
 * See NOTICE for upstream and source references.
 * Copyright: 2025
 */

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import { UupdIndicator } from "./lib/indicator.js";
import { createExtensionSettings, type SettingsFacade } from "./lib/settings.js";
import { SystemdUupdStateProvider, type StateProviderLike } from "./lib/systemdProvider.js";
import { createDeploymentStatusCoordinator } from "./lib/deploymentStatusCoordinator.js";

export default class UupdIndicatorExtension extends Extension {
  private _settings: SettingsFacade | null = null;
  private _provider: StateProviderLike | null = null;
  private _deploymentCoordinator: { destroy(): void; refresh(): void } | null = null;
  private _indicator: InstanceType<typeof UupdIndicator> | null = null;

  override enable(): void {
    try {
      this._settings = createExtensionSettings(this);
      const provider = new SystemdUupdStateProvider();
      this._provider = provider;
      this._deploymentCoordinator = createDeploymentStatusCoordinator(provider, this._settings);
      this._indicator = new UupdIndicator(0.0, "Uupd Activity Indicator");
      this._indicator.setDeploymentRefresh(() => this._deploymentCoordinator?.refresh());
      this._indicator.setSettings(this._settings);
      this._indicator.setProvider(provider);
      Main.panel.addToStatusArea(this.uuid, this._indicator);
      provider.start();
    } catch (error) {
      this.disable();
      throw error;
    }
  }

  override disable(): void {
    this._deploymentCoordinator?.destroy();
    this._deploymentCoordinator = null;
    this._indicator?.destroy();
    this._indicator = null;
    this._provider?.destroy();
    this._provider = null;
    this._settings?.destroy();
    this._settings = null;
  }
}
