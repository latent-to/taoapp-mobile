package app.tao.androidshell

import android.content.ComponentName
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.hardware.display.DisplayManager
import android.view.Display
import android.view.RoundedCorner
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val DEFAULT_ICON = "Default"

/**
 * What Android's shell knows about the app: its home-screen icon, and the display's own
 * corners.
 *
 * The icon is a launcher alias: `MainActivityDefault` and one alias per alternate icon
 * (`MainActivityDev`), all leading to LauncherActivity, which opens MainActivity in a task of
 * its own (plugins/withAndroidIconAliases.js). No task of the app starts at an alias, so
 * switching — one alias on, the others off — closes nothing, and is made at once.
 */
class AndroidShellModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AndroidShell")

    OnCreate { reconcile() }

    // The alternate icon in use, or null for the default.
    Function("getIconName") {
      val pm = packageManager() ?: return@Function null
      iconAliases(pm).firstOrNull { it.name != DEFAULT_ICON && isEnabled(pm, it.info) }?.name
    }

    AsyncFunction("setIconName") { name: String? ->
      val pm = packageManager() ?: throw IllegalStateException("No package manager")
      show(pm, name ?: DEFAULT_ICON)
    }

    // The display's largest corner radius in dp; 0 for square corners. Asked of the display
    // itself, which needs no activity on screen to say it.
    AsyncFunction("getDisplayCornerRadius") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      val display = context.getSystemService(DisplayManager::class.java)
        ?.getDisplay(Display.DEFAULT_DISPLAY) ?: return@AsyncFunction null
      val largest = intArrayOf(
        RoundedCorner.POSITION_TOP_LEFT,
        RoundedCorner.POSITION_TOP_RIGHT,
        RoundedCorner.POSITION_BOTTOM_RIGHT,
        RoundedCorner.POSITION_BOTTOM_LEFT
      ).maxOf { display.getRoundedCorner(it)?.radius ?: 0 }
      (largest / context.resources.displayMetrics.density).toDouble()
    }
  }

  /**
   * One icon, whatever an earlier build or an interrupted switch left (component states
   * outlive updates): an alternate icon on beside the default one is the one chosen.
   * MainActivity itself is turned back on by LauncherActivity, the way into the app.
   */
  private fun reconcile() {
    val pm = packageManager() ?: return
    val enabled = iconAliases(pm).filter { isEnabled(pm, it.info) }
    if (enabled.size > 1) show(pm, enabled.first { it.name != DEFAULT_ICON }.name)
  }

  private fun show(pm: PackageManager, wanted: String) {
    val aliases = iconAliases(pm)
    val target = aliases.firstOrNull { it.name == wanted }
      ?: throw IllegalArgumentException("No launcher alias for icon $wanted")
    // On first, so the app is never left without an icon; then the others off.
    pm.setComponentEnabledSetting(
      target.component,
      PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
      PackageManager.DONT_KILL_APP
    )
    for (alias in aliases) {
      if (alias.name == wanted) continue
      pm.setComponentEnabledSetting(
        alias.component,
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
        PackageManager.DONT_KILL_APP
      )
    }
  }

  private class IconAlias(val name: String, val info: ActivityInfo, val component: ComponentName)

  private fun packageManager(): PackageManager? = appContext.reactContext?.packageManager

  @Suppress("DEPRECATION")
  private fun activities(pm: PackageManager): Array<ActivityInfo> {
    val pkg = appContext.reactContext?.packageName ?: return emptyArray()
    return pm.getPackageInfo(
      pkg,
      PackageManager.GET_ACTIVITIES or PackageManager.MATCH_DISABLED_COMPONENTS
    ).activities ?: emptyArray()
  }

  /** Every icon alias, named by its suffix (`Default`, `Dev`). */
  private fun iconAliases(pm: PackageManager): List<IconAlias> {
    val pkg = appContext.reactContext?.packageName ?: return emptyList()
    val main = findMainActivity(pm, pkg)?.name ?: return emptyList()
    return activities(pm)
      .filter { it.targetActivity != null && it.name.startsWith(main) && it.name != main }
      .map { IconAlias(it.name.removePrefix(main), it, ComponentName(it.packageName, it.name)) }
  }

  private fun isEnabled(pm: PackageManager, info: ActivityInfo): Boolean =
    when (pm.getComponentEnabledSetting(ComponentName(info.packageName, info.name))) {
      PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
      PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> info.enabled
      else -> false
    }
}
