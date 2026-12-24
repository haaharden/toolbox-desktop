import com.android.build.api.dsl.LibraryExtension
import org.gradle.api.JavaVersion
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.artifacts.VersionCatalogsExtension
import org.gradle.kotlin.dsl.configure
import org.gradle.kotlin.dsl.dependencies
import org.gradle.kotlin.dsl.getByType
import org.gradle.kotlin.dsl.project

/** Common Android library configuration for the built-in Toolbox plugins. */
class ToolboxPluginAndroidConvention : Plugin<Project> {
  override fun apply(target: Project) = with(target) {
    pluginManager.apply("com.android.library")
    pluginManager.apply("org.jetbrains.kotlin.plugin.compose")
    pluginManager.apply("org.jetbrains.kotlin.plugin.serialization")

    val libs = extensions.getByType<VersionCatalogsExtension>().named("libs")
    val vCode = rootProject.extensions.extraProperties["toolboxVersionCode"] as Int
    val hostVName = rootProject.extensions.extraProperties["toolboxVersionName"] as String

    extensions.configure<LibraryExtension> {
      compileSdk = 36

      defaultConfig {
        minSdk = 29
        buildConfigField("int", "VERSION_CODE", "$vCode")
        buildConfigField("String", "VERSION_NAME", "\"$hostVName\"")
        val consumerPro = file("consumer-rules.pro")
        if (consumerPro.exists()) {
          consumerProguardFiles(consumerPro)
        }
      }

      compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
      }

      buildFeatures {
        compose = true
        buildConfig = true
        shaders = false
      }
    }

    dependencies {
      add("implementation", project(":platform:sdk"))
      add("implementation", project(":platform:ui"))

      val composeBom = platform(libs.findLibrary("androidx-compose-bom").get())
      add("implementation", composeBom)

      add("implementation", libs.findLibrary("androidx-core-ktx").get())
      add("implementation", libs.findLibrary("androidx-lifecycle-runtime-ktx").get())
      add("implementation", libs.findLibrary("androidx-lifecycle-runtime-compose").get())
      add("implementation", libs.findLibrary("androidx-lifecycle-viewmodel-compose").get())
      add("implementation", libs.findLibrary("androidx-activity-compose").get())

      add("implementation", libs.findLibrary("androidx-compose-ui").get())
      add("implementation", libs.findLibrary("androidx-compose-ui-tooling-preview").get())
      add("implementation", libs.findLibrary("androidx-compose-material3").get())
      add("implementation", libs.findLibrary("androidx-compose-material-icons-extended").get())
      add("debugImplementation", libs.findLibrary("androidx-compose-ui-tooling").get())

      add("implementation", libs.findLibrary("kotlinx-serialization-json").get())

      add("testImplementation", libs.findLibrary("junit").get())
      add("testImplementation", libs.findLibrary("kotlinx-coroutines-test").get())
    }

  }
}
