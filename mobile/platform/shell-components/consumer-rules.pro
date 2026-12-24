# Manifest components are kept by AGP. Shizuku reflects this non-manifest UserService.
-keep class com.self.zai.shell.ZaiShellService {
    public <init>();
}

# Glance uses WorkManager, whose Room database is instantiated via reflection.
# Room's consumer rules keep the class name but not this generated constructor in full mode.
-keepclassmembers class androidx.work.impl.WorkDatabase_Impl {
    public <init>();
}

# WorkManager also instantiates request input mergers from the persisted class names.
-keepclassmembers class * extends androidx.work.InputMerger {
    public <init>();
}
