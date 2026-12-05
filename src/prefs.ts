import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import Adw from "gi://Adw";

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
      subtitle: _("Keep the indicator visible when a system update is staged and a restart is required."),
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
    window.add(page);
    let cleanedUp = false;
    const cleanup = (): void => {
      if (cleanedUp)
        return;
      cleanedUp = true;
      if (visibilitySettingsChangedId)
        settings.disconnect(visibilitySettingsChangedId);
      Gio.Settings.unbind(rebootRow, "active");
      Gio.Settings.unbind(notificationsRow, "active");
    };
    window.connect("close-request", cleanup);
    window.connect("destroy", cleanup);
  }
}
