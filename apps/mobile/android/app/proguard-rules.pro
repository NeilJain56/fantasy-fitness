# Project-specific R8 rules. Capacitor core and the npm plugins ship their own consumer rules.

# App-local Capacitor plugins: the bridge finds plugin classes, @PluginMethod methods and
# @ActivityCallback methods by reflection, so their names must survive minification.
-keep @com.getcapacitor.annotation.CapacitorPlugin public class com.playscrimmage.app.** {
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.PluginMethod public <methods>;
    public <init>(...);
}
-keep class com.playscrimmage.app.BackgroundHealthSyncPlugin { *; }

# WorkManager instantiates workers by class name (stored in its database across app updates).
-keep class com.playscrimmage.app.BackgroundHealthSyncWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# Readable crash stack traces in Play Console (upload the mapping file with each release).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
