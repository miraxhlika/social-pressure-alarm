Pod::Spec.new do |s|
  s.name           = 'CheckpointWidgetBridge'
  s.version        = '1.0.0'
  s.summary        = 'Shares the checkpoint widget snapshot with the WidgetKit extension.'
  s.description    = 'Local Expo module that writes the widget snapshot to the App Group UserDefaults and reloads WidgetKit timelines.'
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

  # WidgetKit ships with iOS 14, below the app's deployment target.
  s.frameworks = 'WidgetKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
