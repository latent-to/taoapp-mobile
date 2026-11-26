Pod::Spec.new do |s|
  s.name           = 'BackgroundHold'
  s.version        = '1.0.0'
  s.summary        = 'Short background execution holds for TAO.app'
  s.description    = 'Asks iOS for the ~30s background grace so an in-flight submission can finish after the app is backgrounded.'
  s.license        = 'MIT'
  s.author         = 'TAO.app'
  s.homepage       = 'https://tao.app'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
