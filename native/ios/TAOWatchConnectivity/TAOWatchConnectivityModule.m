#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(TAOWatchConnectivity, NSObject)

RCT_EXTERN_METHOD(publishSnapshot:(NSDictionary *)snapshot
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getStatus:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
