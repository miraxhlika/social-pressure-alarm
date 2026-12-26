Pod::Spec.new do |s|
  s.name           = 'CheckpointSteps'
  s.version        = '1.0.0'
  s.summary        = 'Counts steps while a checkpoint is open.'
  s.description    = 'Local Expo module over CMPedometer, so a checkpoint can be finished by walking.'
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

  s.frameworks = 'CoreMotion'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
