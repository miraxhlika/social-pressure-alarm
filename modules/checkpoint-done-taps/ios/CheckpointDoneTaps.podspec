Pod::Spec.new do |s|
  s.name           = 'CheckpointDoneTaps'
  s.version        = '1.0.0'
  s.summary        = 'Saves Done taps on checkpoint reminders.'
  s.description    = 'Local Expo module that saves a Done tap on a reminder the moment it happens, so it counts even if iOS ends the app before JavaScript has started.'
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

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
