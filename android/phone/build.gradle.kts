import org.gradle.process.ExecOperations
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import javax.inject.Inject

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin)
}

android {
    namespace = "app.accretion.phone"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig {
        minSdk = 26
        targetSdk = 36
    }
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

/** Builds the web app into the phone app. Needs `npm ci` in web/ once. */
abstract class BuildPage @Inject constructor(private val exec: ExecOperations) : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val sources: ConfigurableFileCollection

    @get:Internal
    abstract val web: DirectoryProperty

    @get:OutputDirectory
    abstract val assets: DirectoryProperty

    @TaskAction
    fun build() {
        exec.exec {
            workingDir(web)
            commandLine("npm", "run", "build:android", "--", "--outDir", assets.dir("page").get().asFile.path, "--emptyOutDir")
        }
    }
}

val buildPage = tasks.register<BuildPage>("buildPage") {
    web = rootProject.layout.projectDirectory.dir("../web")
    sources.from(listOf("src", "public", "index.html", "package.json", "package-lock.json", "tsconfig.json", "vite.android.config.ts").map { web.file(it) })
}

androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(buildPage, BuildPage::assets) }

dependencies {
    implementation(project(":common"))
    implementation(libs.activity)
    implementation(libs.webkit)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test)
}

tasks.withType<Test>().configureEach {
    val plan = rootProject.file("../spec/fixtures/plan.json")
    inputs.file(plan)
    systemProperty("plan", plan.path)
}
