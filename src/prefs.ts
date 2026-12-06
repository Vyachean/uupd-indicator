import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import Adw from "gi://Adw";
import { checkStableRelease, RELEASES_URL } from "./lib/releaseCheck.js";

import {
  ExtensionPreferences,
  gettext as _,
} from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import {
  SETTINGS_SCHEMA_ID,
  NOTIFY_EVENTS_KEY,
  getVisibilityMode,
  SHOW_REBOOT_REQUIRED_KEY,
  VISIBILITY_MODE_KEY,
  VISIBILITY_MODE_ALWAYS,
  VISIBILITY_MODE_AUTO,
} from "./lib/settings.js";

export default class UupdIndicatorPreferences extends ExtensionPreferences {
  override async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    const settings = this.getSettings(SETTINGS_SCHEMA_ID);
    const visibilityOptions = [
      {
        id: VISIBILITY_MODE_AUTO,
        label: _("Auto"),
        subtitle: _("Show during updates, failures or when a restart is required"),
      },
      {
        id: VISIBILITY_MODE_ALWAYS,
        label: _("Always"),
        subtitle: _("Keep the indicator visible in the top bar"),
      },
    ];
    const defaultVisibilityOption = visibilityOptions[0]!;
    const page = new Adw.PreferencesPage({
      title: _("General"),
      icon_name: "preferences-system-symbolic",
    });
    const group = new Adw.PreferencesGroup({
      title: _("Indicator"),
    });
    const row = new Adw.ComboRow({
      title: _("Visibility"),
      model: Gtk.StringList.new(visibilityOptions.map(option => option.label)),
    });

    const syncVisibility = (): void => {
      const selected = getVisibilityMode(settings) === VISIBILITY_MODE_ALWAYS ? 1 : 0;
      row.subtitle = (visibilityOptions[selected] ?? defaultVisibilityOption).subtitle;
      if (row.selected !== selected)
        row.selected = selected;
    };
    syncVisibility();
    row.connect("notify::selected", () => {
      const option = visibilityOptions[row.selected] ?? defaultVisibilityOption;
      if (getVisibilityMode(settings) !== option.id)
        settings.set_string(VISIBILITY_MODE_KEY, option.id);
    });
    const visibilitySettingsChangedId = settings.connect(`changed::${VISIBILITY_MODE_KEY}`, syncVisibility);

    const rebootRow = new Adw.SwitchRow({
      title: _("Show restart-required status"),
      subtitle: _("Show a prepared update and its restart requirement; current OS version remains available."),
    });
    settings.bind(SHOW_REBOOT_REQUIRED_KEY, rebootRow, "active", Gio.SettingsBindFlags.DEFAULT);

    const notificationsRow = new Adw.SwitchRow({
      title: _("System notifications"),
      subtitle: _("Notify once about an observed update failure or restart requirement."),
    });
    settings.bind(NOTIFY_EVENTS_KEY, notificationsRow, "active", Gio.SettingsBindFlags.DEFAULT);

    group.add(row);
    group.add(rebootRow);
    group.add(notificationsRow);
    page.add(group);
    const releaseGroup = new Adw.PreferencesGroup({ title: _("Extension updates") });
    const releaseRow = new Adw.ActionRow({
      title: _("Check for a stable release"),
      subtitle: _("Contacts GitHub only when requested. Does not install updates."),
    });
    const checkButton = new Gtk.Button({ label: _("Check"), valign: Gtk.Align.CENTER });
    releaseRow.add_suffix(checkButton);
    const releasesRow = new Adw.ActionRow({ title: _("GitHub releases and installation instructions") });
    releasesRow.add_suffix(new Gtk.LinkButton({ uri: RELEASES_URL, label: _("Open"), valign: Gtk.Align.CENTER }));
    releaseGroup.add(releaseRow);
    releaseGroup.add(releasesRow);
    page.add(releaseGroup);
    window.add(page);

    let releaseCheck: Gio.Cancellable | null = null;
    let cleanedUp = false;
    const checkRelease = async (): Promise<void> => {
      if (releaseCheck || cleanedUp)
        return;
      const cancellable = new Gio.Cancellable();
      releaseCheck = cancellable;
      checkButton.sensitive = false;
      releaseRow.subtitle = _("Checking…");
      try {
        const result = await checkStableRelease(this.metadata.version, cancellable);
        if (cancellable.is_cancelled())
          return;
        switch (result.status) {
        case "available":
          releaseRow.subtitle = _("A newer stable version is available: v") + String(result.version);
          break;
        case "current":
          releaseRow.subtitle = _("No newer stable release.");
          break;
        case "unavailable":
          releaseRow.subtitle = _("No published stable release was found.");
          break;
        case "unavailable-http":
          releaseRow.subtitle = _("HTTP support is unavailable. Open GitHub releases instead.");
          break;
        case "error":
          releaseRow.subtitle = _("Unable to check. Try again or open GitHub releases.");
          break;
        }
      } finally {
        if (!cancellable.is_cancelled()) {
          releaseCheck = null;
          checkButton.sensitive = true;
        }
      }
    };
    checkButton.connect("clicked", () => { void checkRelease(); });
    const cleanup = (): void => {
      if (cleanedUp)
        return;
      cleanedUp = true;
      releaseCheck?.cancel();
      releaseCheck = null;
      if (visibilitySettingsChangedId)
        settings.disconnect(visibilitySettingsChangedId);
      Gio.Settings.unbind(rebootRow, "active");
      Gio.Settings.unbind(notificationsRow, "active");
    };
    window.connect("close-request", cleanup);
    window.connect("destroy", cleanup);
  }
}
