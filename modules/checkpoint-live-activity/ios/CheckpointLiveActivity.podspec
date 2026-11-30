Pod::Spec.new do |s|
  s.name           = 'CheckpointLiveActivity'
  s.version        = '1.0.0'
  s.summary        = 'Starts, updates, and ends Checkpoint Alarm Live Activities.'
  s.description    = 'Local Expo module bridging ActivityKit for the checkpoint Lock Screen and Dynamic Island countdown.'
  s.license        = 'UNLICENSED'
  s.author         = 'Checkpoint Alarm'
  s.homepage       = 'https://github.com/miraxhlika/social-pressure-alarm'
  s.platforms      = {
    :ios => '15.1'
  }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # ActivityKit ships with iOS 16.1. Weak-link it so the app still launches on
  # iOS 15; every ActivityKit call is behind `#available(iOS 16.2, *)`.
  s.weak_frameworks = 'ActivityKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
