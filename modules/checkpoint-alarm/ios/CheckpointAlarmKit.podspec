Pod::Spec.new do |s|
  s.name           = 'CheckpointAlarmKit'
  s.version        = '1.0.0'
  s.summary        = 'Sets, lists and cancels real iOS alarms.'
  s.description    = 'Local Expo module bridging AlarmKit, so a checkpoint can ring through silent mode and Focus.'
  s.license        = 'UNLICENSED'
  s.author         = 'Checkpoint Alarm'
  s.homepage       = 'https://github.com/miraxhlika/social-pressure-alarm'
  s.platforms      = {
    :ios => '16.4'
  }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoNotifications'

  # AlarmKit ships with iOS 26. Weak-link it so the app still launches on older
  # iOS; every AlarmKit call is behind `#available(iOS 26.0, *)`.
  s.weak_frameworks = 'AlarmKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
  # Copied into the app itself, the only place iOS looks for bundled alarm sounds.
  s.resources = "sounds/*.wav"
end
