import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin)
    alias(libs.plugins.compose)
}

android {
    namespace = "app.accretion.wear"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig {
        // Wear OS 3, the first one with Google's and Samsung's watches together.
        minSdk = 30
        targetSdk = 36
    }
    buildFeatures.compose = true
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
    implementation(project(":common"))
    implementation(libs.activity.compose)
    implementation(libs.compose.ui)
    implementation(libs.compose.foundation)
    implementation(libs.lifecycle.compose)
    implementation(libs.wear.compose)
    implementation(libs.tiles)
    implementation(libs.protolayout)
    implementation(libs.complications)
    implementation(libs.ongoing)
    implementation(libs.futures)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test)
    testImplementation(libs.compose.test)
    debugImplementation(libs.compose.test.manifest)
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
