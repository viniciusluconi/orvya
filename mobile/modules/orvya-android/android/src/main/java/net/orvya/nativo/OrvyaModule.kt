package net.orvya.nativo

import android.os.Build
import android.view.View
import android.view.WindowManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** O que o app do Android pede ao sistema e nenhuma biblioteca oferece: o menu suspenso e a capa na lista de apps recentes. */
class OrvyaModule : Module() {
  private var menu: OrvyaMenu? = null

  override fun definition() = ModuleDefinition {
    Name("Orvya")

    /** Abre a lista suspensa presa à view [anchor]. Devolve a posição da opção escolhida, ou -1. */
    AsyncFunction("showMenu") { anchor: Int, content: MenuContent, promise: Promise ->
      val view = appContext.findView<View>(anchor)
      if (view == null || !view.isAttachedToWindow || content.items.isEmpty()) {
        promise.resolve(-1)
        return@AsyncFunction
      }
      menu?.dismiss()
      menu = OrvyaMenu(view, content) { chosen ->
        menu = null
        promise.resolve(chosen)
      }.also { it.show() }
    }.runOnQueue(Queues.MAIN)

    /** Com o bloqueio ligado, a lista de apps recentes não mostra a tela do escritório. */
    AsyncFunction("hideFromRecents") { hidden: Boolean ->
      val activity = appContext.currentActivity ?: return@AsyncFunction
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        activity.setRecentsScreenshotEnabled(!hidden)
      } else if (hidden) {
        // Antes do Android 13, a única forma também impede a captura de tela.
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      } else {
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityDestroys { menu?.dismiss() }
  }
}
