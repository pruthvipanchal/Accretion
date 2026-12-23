import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin)
}

android {
    namespace = "app.accretion.common"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig { minSdk = 26 }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions.unitTests.isIncludeAndroidResources = true
    sourceSets["test"].kotlin.srcDir("../common/src/testing/kotlin")
}

kotlin.compilerOptions {
    jvmTarget = JvmTarget.JVM_17
    allWarningsAsErrors = true
}

dependencies {
    api("app.accretion:core")
    api(libs.core)
    implementation(libs.play.wearable)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test)
}

tasks.withType<Test>().configureEach {
    // The sample's habits, written by the web app. Tests draw them for real, on the watch's own size.
    val plan = rootProject.file("../spec/fixtures/plan.json")
    inputs.file(plan)
    systemProperty("plan", plan.path)
    systemProperty("robolectric.graphicsMode", "NATIVE")
    systemProperty("robolectric.pixelCopyRenderMode", "hardware")
    maxHeapSize = "2g"
}
