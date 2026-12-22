# Changelog

## [0.10.0](https://github.com/wompland/wompland/compare/oidc-client-v0.9.1...oidc-client-v0.10.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* **oidc-client:** accessToken, bearerSubject and requirePersonTokenOrAccessToken are gone.

### Features

* move the shared lists to the new tokens ([8840d12](https://github.com/wompland/wompland/commit/8840d1227334a8e52cc04868e0dc8b5031709b79))
* **oidc-client:** remove bearerSubject ([01fc1fe](https://github.com/wompland/wompland/commit/01fc1fe601905731d2b6c9bbb10b619e5541ed6e)), refs [#126](https://github.com/wompland/wompland/issues/126)
* **oidc-client:** request and check tokens between womps ([8eeed4f](https://github.com/wompland/wompland/commit/8eeed4f084dffb4042f9a57b2dd9f62c9727e309))
* **oidc-client:** request and check tokens between womps ([1213a42](https://github.com/wompland/wompland/commit/1213a42ece933873a32a8adb3d037b2d4bdea0df)), refs [#125](https://github.com/wompland/wompland/issues/125)
* **oidc-client:** take both kinds of token while womps move ([33427bf](https://github.com/wompland/wompland/commit/33427bfc72ac897eb1a2f308545ea8379e3ef071))
* take only the new tokens for the shared lists ([5c80100](https://github.com/wompland/wompland/commit/5c80100f308a6c1eaed87e97c9d9d6f8ea3cf76e))

## [0.9.1](https://github.com/wompland/wompland/compare/oidc-client-v0.9.0...oidc-client-v0.9.1) (2026-12-17)


### Bug Fixes

* **oidc-client:** let a public route try silent sign-in ([e678008](https://github.com/wompland/wompland/commit/e678008618ccf668c8bd2a20fab21c176c2f4b05))
* **riverwomp:** show who is signed in on public river pages ([4575932](https://github.com/wompland/wompland/commit/457593281758564353beb5983618222dd32d38a0))

## [0.9.0](https://github.com/wompland/wompland/compare/oidc-client-v0.8.0...oidc-client-v0.9.0) (2026-12-15)


### Features

* **oidc-client:** sign people in silently when AuthWomp knows them ([21e8e79](https://github.com/wompland/wompland/commit/21e8e79457c48cc23c4f40e20b23a12f4c0ed10d))
* **oidc-client:** sign people in silently when AuthWomp knows them ([e0b663b](https://github.com/wompland/wompland/commit/e0b663b5540fd49086c8cfade214463c898ebd89))

## [0.8.0](https://github.com/wompland/wompland/compare/oidc-client-v0.7.0...oidc-client-v0.8.0) (2026-12-15)


### Features

* **oidc-client:** tell whether a request is signed in ([4324e32](https://github.com/wompland/wompland/commit/4324e32568a844c39e25e33884ea768096c9e716))

## [0.7.0](https://github.com/wompland/wompland/compare/oidc-client-v0.6.0...oidc-client-v0.7.0) (2026-12-13)


### Features

* **oidc-client:** let one womp ask another on a person's behalf ([1f55e6a](https://github.com/wompland/wompland/commit/1f55e6a74721ff79cf16f0039509556232e8f2fc))
* **oidc-client:** say what the womp's public URL is ([8215cac](https://github.com/wompland/wompland/commit/8215cacea867ed1f97014161f9474a6eb86510a0))

## [0.6.0](https://github.com/wompland/wompland/compare/oidc-client-v0.5.0...oidc-client-v0.6.0) (2026-12-12)


### Features

* **oidc-client:** give womps the person's username ([ea6e26f](https://github.com/wompland/wompland/commit/ea6e26fdced1e68397e83cdaf05914979f959542))
* **tubewomp:** put usernames in published URLs ([9c46f6e](https://github.com/wompland/wompland/commit/9c46f6e6319ffd1105eb96ffd8ce9b94e91365df))

## [0.5.0](https://github.com/wompland/wompland/compare/oidc-client-v0.4.0...oidc-client-v0.5.0) (2026-12-12)


### Features

* **oidc-client:** send logs to OpenTelemetry ([aabf459](https://github.com/wompland/wompland/commit/aabf459616088cdb5fc149463987c482bdb74973))
* send logs to OpenTelemetry ([f558865](https://github.com/wompland/wompland/commit/f558865c599b763d660dad79ab95d59c5d5ef962))
* **telemetry:** send logs to OpenTelemetry ([54d4072](https://github.com/wompland/wompland/commit/54d40728bdf678171d4a817e26fcec2846054176))

## [0.4.0](https://github.com/wompland/wompland/compare/oidc-client-v0.3.0...oidc-client-v0.4.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* **oidc-client:** OIDC_ALLOWED_USERS is gone. Choose who may use a womp in AuthWomp's admin.

### Features

* choose who may use each app with groups, and add an app menu ([233c735](https://github.com/wompland/wompland/commit/233c73571af0fc0bf4e2c10e8233a4b97304ec29))
* **oidc-client:** let AuthWomp decide who may use a womp ([e48e315](https://github.com/wompland/wompland/commit/e48e3159cfabce883cf0debff937c6be42d31886))

## [0.3.0](https://github.com/wompland/wompland/compare/oidc-client-v0.2.0...oidc-client-v0.3.0) (2026-12-12)


### Features

* **oidc-client:** sign out of AuthWomp too ([3beee2b](https://github.com/wompland/wompland/commit/3beee2b5f5b46b8bde0e09eb6e972a26439ba86c))

## [0.2.0](https://github.com/wompland/wompland/compare/oidc-client-v0.1.0...oidc-client-v0.2.0) (2026-12-12)


### Features

* **oidc-client:** add a package that signs people in to a womp with AuthWomp ([75df993](https://github.com/wompland/wompland/commit/75df99380df8629f25b8a1028add0df37ac79357))
