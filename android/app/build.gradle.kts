plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.fooddiary"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.fooddiary"
        minSdk = 28
        targetSdk = 35
        versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = "1.$versionCode"
        // Where newer versions are published. Given by the build, never written here.
        buildConfigField("String", "UPDATES_URL", "\"${findProperty("updatesUrl") as String? ?: ""}\"")
    }
    // Android only installs an update that is signed with the same key as what it replaces. The key is a secret of the
    // build machine and is not in this repository; without it a build is signed with a key of the moment, for testing.
    val keys = System.getenv("SIGNING_STORE")?.takeIf { it.isNotEmpty() }
    signingConfigs {
        if (keys != null) create("own") {
            storeFile = file(keys)
            storePassword = System.getenv("SIGNING_PASSWORD")
            keyAlias = "food-diary"
            keyPassword = System.getenv("SIGNING_PASSWORD")
        }
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName(if (keys == null) "debug" else "own")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { jvmToolchain(17) }

dependencies {
    implementation("androidx.health.connect:connect-client:1.1.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
}
