// Never published: another app, for the emulator test, that reads the figures the way one of the person's own would.
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.statsreader"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.statsreader"
        minSdk = 29
        targetSdk = 35
        versionCode = 1
        versionName = "1"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { jvmToolchain(17) }
