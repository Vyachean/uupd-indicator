/*
 * License: GPLv3
 * Authors:
 *  Universal Blue Contributors
 * Based on: VanillaOS Update Check Extension
 * Copyright: 2025
 */

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import { UupdIndicator } from "./lib/indicator.js";
import { createExtensionSettings, type SettingsFacade, type VisibilityMode } from "./lib/settings.js";
import { FakeUupdStateProvider, SystemdUupdStateProvider, type StateProviderLike } from "./lib/systemdProvider.js";
import { createDeploymentStatusCoordinator } from "./lib/deploymentStatusCoordinator.js";
import type { ExtensionState } from "./lib/state.js";

export default class UupdIndicatorExtension extends Extension {
  private _settings: SettingsFacade | null = null;
  private _provider: StateProviderLike | null = null;
  private _deploymentCoordinator: { destroy(): void } | null = null;
  private _indicator: InstanceType<typeof UupdIndicator> | null = null;
  private _fakeProvider: (StateProviderLike & { setState(nextState: Partial<ExtensionState>): void }) | null = null;

  override enable(): void {
    try {
      this._settings = createExtensionSettings(this);
      const provider = new SystemdUupdStateProvider();
      this._provider = provider;
      this._deploymentCoordinator = createDeploymentStatusCoordinator(provider, this._settings);
      this._indicator = new UupdIndicator(0.0, "Universal Blue Update Indicator");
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
    this._fakeProvider = null;
    this._settings?.destroy();
    this._settings = null;
  }

  /** A seam for the isolated GNOME Shell smoke test; provider ownership stays here. */
  setStateForTesting(nextState: Partial<ExtensionState>): void {
    let fakeProvider = this._fakeProvider;
    if (!fakeProvider) {
      this._deploymentCoordinator?.destroy();
      this._deploymentCoordinator = null;
      fakeProvider = new FakeUupdStateProvider();
      this._fakeProvider = fakeProvider;
      this._replaceProvider(fakeProvider);
    }

    fakeProvider.setState(nextState);
  }

  setVisibilityModeForTesting(mode: VisibilityMode): void {
    this._settings?.setVisibilityMode(mode);
  }

  setShowRebootRequiredForTesting(enabled: boolean): void {
    this._settings?.setShowRebootRequired(enabled);
  }

  clearTestState(): void {
    if (this._fakeProvider) {
      this._fakeProvider = null;
      const provider = new SystemdUupdStateProvider();
      this._replaceProvider(provider);
      if (this._settings)
        this._deploymentCoordinator = createDeploymentStatusCoordinator(provider, this._settings);
    }
  }

  private _replaceProvider(provider: StateProviderLike): void {
    const previous = this._provider;
    this._provider = provider;
    this._indicator?.setProvider(provider);
    provider.start();
    previous?.destroy();
  }
}
