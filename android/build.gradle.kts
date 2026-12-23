import com.android.build.api.dsl.ApplicationExtension
import java.util.Properties

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin) apply false
    alias(libs.plugins.compose) apply false
}

// The same version as web/package.json. The phone's code ends in 0, the watch's in 1.
val release = "0.3.0"
val code = release.split(".").fold(0) { n, part -> n * 100 + part.toInt() }

subprojects {
    plugins.withId("com.android.application") {
        extensions.configure<ApplicationExtension> {
            defaultConfig {
                // Phone and watch only find each other with the same id and the same key.
                applicationId = "app.accretion"
                versionName = release
                versionCode = code * 10 + if (project.name == "wear") 1 else 0
            }
            // Not in git: storeFile, storePassword, keyAlias and keyPassword. See README.md.
            val key = Properties().apply { rootProject.file("signing.properties").takeIf(File::exists)?.inputStream()?.use(::load) }
            if (key.isNotEmpty()) {
                signingConfigs.create("own") {
                    storeFile = rootProject.file(key.getProperty("storeFile"))
                    storePassword = key.getProperty("storePassword")
                    keyAlias = key.getProperty("keyAlias")
                    keyPassword = key.getProperty("keyPassword")
                }
            }
            buildTypes {
                named("release") {
                    isMinifyEnabled = true
                    isShrinkResources = true
                    proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
                    signingConfig = signingConfigs.findByName("own")
                }
            }
        }
    }
}
