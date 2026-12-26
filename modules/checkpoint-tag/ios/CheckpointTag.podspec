Pod::Spec.new do |s|
  s.name           = 'CheckpointTag'
  s.version        = '1.0.0'
  s.summary        = 'Reads the NFC tag a checkpoint is finished with.'
  s.description    = 'Local Expo module over CoreNFC. It reads only the number of a tag, hands over a hash of it, and never writes.'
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

  s.frameworks = 'CoreNFC', 'CryptoKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
