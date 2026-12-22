plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.fooddiary.health"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.fooddiary.health"
        minSdk = 28
        targetSdk = 35
        versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = "1.$versionCode"
        // The address of the food diary. Given by the build, never written here.
        val appUrl = findProperty("appUrl") as String? ?: error("Pass -PappUrl=https://…/food/")
        require(appUrl.startsWith("https://") && appUrl.endsWith("/"))
        buildConfigField("String", "APP_URL", "\"$appUrl\"")
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            // No signing key is kept in a public repository. The build machine's own is used, so a rebuilt helper has to
            // be uninstalled and installed again rather than updated. It holds nothing but its pairing code.
            signingConfig = signingConfigs.getByName("debug")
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
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
}
