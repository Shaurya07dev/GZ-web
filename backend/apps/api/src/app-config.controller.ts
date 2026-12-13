// What an installed app asks on start (BH-21). Public: a build too old to sign
// in still has to hear that it is too old.
//
// Set MIN_APP_VERSION_ANDROID / MIN_APP_VERSION_IOS (e.g. "1.2.0") to make
// every older install show the update screen. Unset blocks nobody.

import { Controller, Get, Header } from "@nestjs/common";
import { Public } from "./auth/roles.decorator.ts";

@Controller("v1/app-config")
export class AppConfigController {
  @Public()
  @Get()
  @Header("Cache-Control", "public, max-age=60")
  get(): { minAppVersion: { android: string; ios: string } } {
    return {
      minAppVersion: {
        android: process.env.MIN_APP_VERSION_ANDROID?.trim() || "0.0.0",
        ios: process.env.MIN_APP_VERSION_IOS?.trim() || "0.0.0",
      },
    };
  }
}
