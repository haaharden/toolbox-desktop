# Library consumer rules cover kotlinx.serialization, AndroidX and WebView.
# ServiceLoader instantiates the APK's compiled-in plugin entry points.
-keep class * implements com.self.toolbox.pluginapi.ToolboxPlugin {
    public <init>();
}
