package com.self.zai.assistant

import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.self.toolbox.pluginapi.ZaiTileHandler
import com.self.toolbox.pluginapi.findToolboxService

/**
 * Host-owned Quick Settings tile stub ("Z 助手") delegating clicks to the loaded Zai plugin.
 */
class ZaiAssistTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            state = Tile.STATE_INACTIVE
            updateTile()
        }
    }

    override fun onClick() {
        super.onClick()
        findToolboxService<ZaiTileHandler>()?.onClick(this)
    }
}
