plugins {
  `kotlin-dsl`
}

java {
  sourceCompatibility = JavaVersion.VERSION_17
  targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
  jvmToolchain(17)
}

dependencies {
  implementation("com.android.tools.build:gradle:${libs.versions.androidGradlePlugin.get()}")
  implementation("org.jetbrains.kotlin:compose-compiler-gradle-plugin:${libs.versions.kotlin.get()}")
  implementation("org.jetbrains.kotlin:kotlin-serialization:${libs.versions.kotlin.get()}")
}

gradlePlugin {
  plugins {
    register("toolboxPluginAndroid") {
      id = "toolbox.plugin.android"
      implementationClass = "ToolboxPluginAndroidConvention"
    }
  }
}
