package app.tao.androidshell

import android.app.Activity
import android.app.ActivityManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.os.Bundle

internal const val MAIN_ACTIVITY = "MainActivity"

/** The one real activity, by its class name — which need not share the package's id. */
@Suppress("DEPRECATION")
internal fun findMainActivity(pm: PackageManager, packageName: String): ActivityInfo? =
  pm.getPackageInfo(
    packageName,
    PackageManager.GET_ACTIVITIES or PackageManager.MATCH_DISABLED_COMPONENTS
  ).activities?.firstOrNull { it.targetActivity == null && it.name.endsWith(".$MAIN_ACTIVITY") }

/**
 * Where every home-screen icon leads (plugins/withAndroidIconAliases.js): it opens
 * MainActivity in a task of its own and is gone before it draws.
 *
 * Android closes the task of a component that is turned off, and a task opened straight from
 * an icon's alias is that alias's. This one lives in no task of the app's (an empty affinity),
 * so the app's task always starts at MainActivity, which is never turned off: an icon can be
 * switched at any moment, with the app on screen, and nothing closes.
 *
 * Being the way in, it is also where MainActivity is turned back on if a build that switched
 * icons by turning it off left it so (component states outlive updates) — turning a
 * component on closes nothing.
 */
class LauncherActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    findMainActivity(packageManager, packageName)?.let { info ->
      val main = ComponentName(info.packageName, info.name)
      if (
        packageManager.getComponentEnabledSetting(main) ==
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED
      ) {
        packageManager.setComponentEnabledSetting(
          main,
          PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
          PackageManager.DONT_KILL_APP
        )
      }
      // The app already open comes back as it was, as an icon tap on MainActivity itself
      // brings its task forward; otherwise MainActivity starts a task of its own.
      val tasks = getSystemService(ActivityManager::class.java)?.appTasks.orEmpty()
      val open = tasks.firstOrNull { task ->
        runCatching { task.taskInfo }.getOrNull()
          ?.let { it.baseIntent.component == main && it.numActivities > 0 } == true
      }
      if (open != null) {
        open.moveToFront()
      } else {
        startActivity(Intent(intent).setComponent(main).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }
    finish()
  }
}
