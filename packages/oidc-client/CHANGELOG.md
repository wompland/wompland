# Changelog

## [0.15.1](https://github.com/wompland/wompland/compare/oidc-client-v0.15.0...oidc-client-v0.15.1) (2027-01-02)


### Bug Fixes

* **oidc-client:** ask who is signed in at every page load ([#296](https://github.com/wompland/wompland/issues/296)) ([e1ecd94](https://github.com/wompland/wompland/commit/e1ecd943d04f2ca09eb7c319117dc1920dcffb8e))

## [0.15.0](https://github.com/wompland/wompland/compare/oidc-client-v0.14.0...oidc-client-v0.15.0) (2026-12-25)


### Features

* **authwomp:** connect agents with only the MCP address, and show pending approvals ([986933c](https://github.com/wompland/wompland/commit/986933cca4f4c807581fb01b122c107ca766870a))

## [0.14.0](https://github.com/wompland/wompland/compare/oidc-client-v0.13.0...oidc-client-v0.14.0) (2026-12-24)


### Features

* **authwomp:** let agents such as Claude sign in for MCP ([75943d1](https://github.com/wompland/wompland/commit/75943d10796df457f46c631c1554a0421df46bf1))
* **authwomp:** treat WompLand's own womps as one app ([ab53a67](https://github.com/wompland/wompland/commit/ab53a673d3a34e85b78c422d2e60474d2477058b))
* **oidc-client:** connect a womp without showing the person anything ([d83a9b9](https://github.com/wompland/wompland/commit/d83a9b901bc22efa767b9d55f583ebb95a43e80a))
* **oidc-client:** protect a womp's MCP server ([28168b9](https://github.com/wompland/wompland/commit/28168b98518175317491cda1592501f42cb36f9d)), refs [#206](https://github.com/wompland/wompland/issues/206)


### Bug Fixes

* connect only the person who is signed in to the womp ([f62aa41](https://github.com/wompland/wompland/commit/f62aa41bd47d97b12fa2cace4db69b0d786ad41b))

## [0.13.0](https://github.com/wompland/wompland/compare/oidc-client-v0.12.0...oidc-client-v0.13.0) (2026-12-23)


### Features

* **oidc-client:** sign in with any OpenID Connect server ([1423255](https://github.com/wompland/wompland/commit/14232556adfe580365033f23696298e781fb90a0))

## [0.12.0](https://github.com/wompland/wompland/compare/oidc-client-v0.11.2...oidc-client-v0.12.0) (2026-12-23)


### Features

* **oidc-client:** let a person connect a womp that works while they are away ([b84427d](https://github.com/wompland/wompland/commit/b84427d1d3ba3786aae27cd84684e21e0e1628ed))

## [0.11.2](https://github.com/wompland/wompland/compare/oidc-client-v0.11.1...oidc-client-v0.11.2) (2026-12-23)


### Bug Fixes

* **oidc-client:** sign in again after signing out and in at AuthWomp ([ed2e604](https://github.com/wompland/wompland/commit/ed2e604372f585bc616064fb2d10bbb6e76aaef9))

## [0.11.1](https://github.com/wompland/wompland/compare/oidc-client-v0.11.0...oidc-client-v0.11.1) (2026-12-22)


### Bug Fixes

* **oidc-client:** notice within seconds that someone signed out ([9dffa19](https://github.com/wompland/wompland/commit/9dffa19b99dd406f8cfc9d98213e29d7cc3d8067))
* sign people out of every womp when they sign out ([e32d0f2](https://github.com/wompland/wompland/commit/e32d0f2f2472e0e3f02126f418f1f27d7b6bd376))

## [0.11.0](https://github.com/wompland/wompland/compare/oidc-client-v0.10.0...oidc-client-v0.11.0) (2026-12-22)


### Features

* let a womp prove itself to AuthWomp with its own key ([5b3e83d](https://github.com/wompland/wompland/commit/5b3e83d17e6fd8f6f60a52532ecde93b21e9c016))
* let the womps describe themselves to AuthWomp ([aa74f2e](https://github.com/wompland/wompland/commit/aa74f2e581a24f38905a3ee7bba28a43f2c632fa))
* **oidc-client:** publish what a womp asks of AuthWomp ([92947c7](https://github.com/wompland/wompland/commit/92947c7a4bd956340f1f8d56e93c0ef633e35ad4))
* **oidc-client:** publish what a womp asks of AuthWomp ([8cda180](https://github.com/wompland/wompland/commit/8cda1800117b72f726653bcf449d9d9e291934a1)), refs [#156](https://github.com/wompland/wompland/issues/156)
* **oidc-client:** sign in with a key that the womp makes itself ([c31916a](https://github.com/wompland/wompland/commit/c31916aaadd02eadc3f20d6632977e6f4f0bf0c4))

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
