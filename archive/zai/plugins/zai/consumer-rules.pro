# Android exposes these methods by name to the bundled Pi WebView.
-keepclassmembers class com.self.zai.** {
    @android.webkit.JavascriptInterface <methods>;
}
