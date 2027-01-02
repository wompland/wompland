# Changelog

## [1.20.0](https://github.com/wompland/wompland/compare/authwomp-v1.19.0...authwomp-v1.20.0) (2027-01-02)


### Features

* **authwomp:** give the pages the look of the other womps ([#289](https://github.com/wompland/wompland/issues/289)) ([314e21c](https://github.com/wompland/wompland/commit/314e21c9b4347feb33155cb1f5e216494208116e))
* **styles:** share one set of styles between all womps ([#288](https://github.com/wompland/wompland/issues/288)) ([1d8c40a](https://github.com/wompland/wompland/commit/1d8c40a769d9767e56a7eb65a6f8250c44e90c60))

## [1.19.0](https://github.com/wompland/wompland/compare/authwomp-v1.18.1...authwomp-v1.19.0) (2027-01-01)


### Features

* **pinwomp:** add a womp that keeps a person's bookmarks ([#280](https://github.com/wompland/wompland/issues/280)) ([20500f0](https://github.com/wompland/wompland/commit/20500f024cd35b56461a75e39d01e1e049542d83))

## [1.18.1](https://github.com/wompland/wompland/compare/authwomp-v1.18.0...authwomp-v1.18.1) (2026-12-30)


### Bug Fixes

* **authwomp:** refuse request bodies over 1 MB ([1bd5ff5](https://github.com/wompland/wompland/commit/1bd5ff50fe53fb64df53caafb6c55bc3c3ebc8e8))
* **authwomp:** stop before Docker kills it ([792cd96](https://github.com/wompland/wompland/commit/792cd9649f6978a8384488caa702e1005f2f6b38))
* limit requests, protect the TubeWomp admin and stop in time ([76dc33a](https://github.com/wompland/wompland/commit/76dc33a64304e1d16df8e5e443fa3de1d05ae6ec))

## [1.18.0](https://github.com/wompland/wompland/compare/authwomp-v1.17.0...authwomp-v1.18.0) (2026-12-29)


### Features

* **authwomp:** let an app email someone who is away ([ea1a0ff](https://github.com/wompland/wompland/commit/ea1a0ffddbd3cbc06e801b653bb672b0b5a517be))
* **authwomp:** let an app email someone who is away ([ff782b2](https://github.com/wompland/wompland/commit/ff782b2ead567c078dacb06ecef84376e1b0a1d4))

## [1.17.0](https://github.com/wompland/wompland/compare/authwomp-v1.16.0...authwomp-v1.17.0) (2026-12-25)


### Features

* **authwomp:** connect agents with only the MCP address, and show pending approvals ([986933c](https://github.com/wompland/wompland/commit/986933cca4f4c807581fb01b122c107ca766870a))
* **authwomp:** let people connect an agent with only the address of the MCP server ([46d1849](https://github.com/wompland/wompland/commit/46d1849078db5684a3ff731a1a487f04324e95a2))
* **authwomp:** say at the top of the admin page which apps wait for approval ([3c45d81](https://github.com/wompland/wompland/commit/3c45d81644221b9caa639eb367e05b3a1ed4fded))


### Bug Fixes

* **authwomp:** count all agents as one, and read their documents one at a time ([36bc9b3](https://github.com/wompland/wompland/commit/36bc9b351ce6398ff3a47a5b5ab697cb9846a3fe))
* **authwomp:** refuse return addresses that name another site after dot segments ([a3f2db2](https://github.com/wompland/wompland/commit/a3f2db2fe75cfd1d9ed7e577bd0450cd300a62c5))
* **authwomp:** send nobody to the site of an agent before they answered its page ([d25d316](https://github.com/wompland/wompland/commit/d25d316e407480cfa7bff5a8a7dda0efb1b33af5))

## [1.16.0](https://github.com/wompland/wompland/compare/authwomp-v1.15.0...authwomp-v1.16.0) (2026-12-24)


### Features

* **authwomp:** let agents ask for access to sites ([8add386](https://github.com/wompland/wompland/commit/8add38632c4eda48d3a95db7d83e90aae5c4eeda))
* **sitewomp:** let agents read and change sites over MCP ([17ab797](https://github.com/wompland/wompland/commit/17ab7970cfee9b09f62ce4817ec3b55e3588730c))

## [1.15.0](https://github.com/wompland/wompland/compare/authwomp-v1.14.0...authwomp-v1.15.0) (2026-12-24)


### Features

* **sitewomp:** host static sites and publish saves in seconds ([8c47429](https://github.com/wompland/wompland/commit/8c47429ca93ffcce4f7de424434b8f1335ac754e))

## [1.14.0](https://github.com/wompland/wompland/compare/authwomp-v1.13.0...authwomp-v1.14.0) (2026-12-24)


### Features

* **authwomp:** let agents such as Claude sign in for MCP ([75943d1](https://github.com/wompland/wompland/commit/75943d10796df457f46c631c1554a0421df46bf1))
* **authwomp:** let agents such as Claude sign in for MCP ([252ce73](https://github.com/wompland/wompland/commit/252ce734da256db3c3b721e9360ef76d0317286d)), refs [#205](https://github.com/wompland/wompland/issues/205)
* **authwomp:** let an admin make an app part of WompLand ([e359230](https://github.com/wompland/wompland/commit/e3592300b5d92ec1ae3c3c95e52318df8dbbf3e9)), refs [#207](https://github.com/wompland/wompland/issues/207)
* **authwomp:** treat WompLand's own womps as one app ([ab53a67](https://github.com/wompland/wompland/commit/ab53a673d3a34e85b78c422d2e60474d2477058b))


### Bug Fixes

* **authwomp:** end an agent's grant whenever its code is used again ([d25931b](https://github.com/wompland/wompland/commit/d25931bbfd3be790a351bef6a59cd143b9624286))
* connect only the person who is signed in to the womp ([f62aa41](https://github.com/wompland/wompland/commit/f62aa41bd47d97b12fa2cace4db69b0d786ad41b))

## [1.13.0](https://github.com/wompland/wompland/compare/authwomp-v1.12.0...authwomp-v1.13.0) (2026-12-23)


### Features

* **authwomp:** let OpmlWomp ask which lists RiverWomp and ReaderWomp use ([a23c015](https://github.com/wompland/wompland/commit/a23c015924762bf05c20d72fc1350964f5b30252))
* link ReaderWomp and OpmlWomp lists to each other ([dfc113c](https://github.com/wompland/wompland/commit/dfc113c5c19b1cbb341a4b440ffd2e1fd8c86183))

## [1.12.0](https://github.com/wompland/wompland/compare/authwomp-v1.11.2...authwomp-v1.12.0) (2026-12-23)


### Features

* **authwomp:** let an admin allow apps to read and change lists and rivers ([c99d12c](https://github.com/wompland/wompland/commit/c99d12cc9e0d4bb47a144390b26aa0e5fe3449aa))
* **authwomp:** let an admin allow apps to read and change lists and rivers ([0cc6b55](https://github.com/wompland/wompland/commit/0cc6b552763df5dbde5a8382ce635135c6d58e15))

## [1.11.2](https://github.com/wompland/wompland/compare/authwomp-v1.11.1...authwomp-v1.11.2) (2026-12-23)


### Bug Fixes

* **authwomp:** end every womp's sign-in when a womp has an older one ([4639474](https://github.com/wompland/wompland/commit/463947470eb73734b8257c9bea319afd71e081df))

## [1.11.1](https://github.com/wompland/wompland/compare/authwomp-v1.11.0...authwomp-v1.11.1) (2026-12-22)


### Bug Fixes

* **authwomp:** sign people out of every womp when they sign out ([bd1acc5](https://github.com/wompland/wompland/commit/bd1acc58a541556fd27c8f0716f8f6b7edc333f3))
* sign people out of every womp when they sign out ([e32d0f2](https://github.com/wompland/wompland/commit/e32d0f2f2472e0e3f02126f418f1f27d7b6bd376))

## [1.11.0](https://github.com/wompland/wompland/compare/authwomp-v1.10.0...authwomp-v1.11.0) (2026-12-22)


### Features

* **authwomp:** add an app by its address, and approve what it asks for ([8fd1d31](https://github.com/wompland/wompland/commit/8fd1d31182b586f90a8ee3923bd655490990aeb3))
* **authwomp:** add an app by its address, and approve what it asks for ([316f28a](https://github.com/wompland/wompland/commit/316f28a04720ef3c25a137f404fa010300fe9fe5))
* **authwomp:** let an app prove itself with its own key ([8dc281e](https://github.com/wompland/wompland/commit/8dc281eb8f8a38ba9c5c0cb71d9345cd1f1cd96c))
* **authwomp:** let an approval take effect without signing in again ([fd8124d](https://github.com/wompland/wompland/commit/fd8124dae74a555b0e4aba1a500f0ad51a57bf94)), refs [#155](https://github.com/wompland/wompland/issues/155)
* **authwomp:** make an approval count without signing in again ([5254d4e](https://github.com/wompland/wompland/commit/5254d4eb919064aeab104279d5f77f92f94cb8bd))
* **authwomp:** notice when an app's document changes ([72704be](https://github.com/wompland/wompland/commit/72704beae46d5a565324ce44f49154b9c54c0836))
* **authwomp:** notice when an app's document changes ([d9bab24](https://github.com/wompland/wompland/commit/d9bab246858b21c76163c2557a974950d8d094c2))
* let a womp prove itself to AuthWomp with its own key ([5b3e83d](https://github.com/wompland/wompland/commit/5b3e83d17e6fd8f6f60a52532ecde93b21e9c016))

## [1.10.0](https://github.com/wompland/wompland/compare/authwomp-v1.9.0...authwomp-v1.10.0) (2026-12-22)


### Features

* **authwomp:** rotate the signing key once a year ([8affb5f](https://github.com/wompland/wompland/commit/8affb5fae0aa5db75ef1802c24ffbf4ea933c1a5)), refs [#146](https://github.com/wompland/wompland/issues/146)

## [1.9.0](https://github.com/wompland/wompland/compare/authwomp-v1.8.1...authwomp-v1.9.0) (2026-12-21)


### Features

* **authwomp:** issue access tokens for one destination ([dd4cb1a](https://github.com/wompland/wompland/commit/dd4cb1a0fd8a21dbee6b994adc7de882ef78beca))
* **authwomp:** issue access tokens for one destination ([8b1faf0](https://github.com/wompland/wompland/commit/8b1faf0c82cfab233559ce665abec9cc36e229b8)), refs [#122](https://github.com/wompland/wompland/issues/122)
* **authwomp:** let people connect apps ([ebb1472](https://github.com/wompland/wompland/commit/ebb147243f89723f8a0a1cde257adc4d00f79077))
* **authwomp:** let people connect apps ([cc3815d](https://github.com/wompland/wompland/commit/cc3815d25c280ee2ccc6d048b554d344e81cae55)), refs [#124](https://github.com/wompland/wompland/issues/124)
* **authwomp:** rotate signing keys ([adc1039](https://github.com/wompland/wompland/commit/adc10398e46731fe14ec51bf4ce0f9320b68bd85))
* **authwomp:** rotate signing keys ([f1116cd](https://github.com/wompland/wompland/commit/f1116cd9a5428cce4387618416a91e2038f3fa46)), refs [#123](https://github.com/wompland/wompland/issues/123)

## [1.8.1](https://github.com/wompland/wompland/compare/authwomp-v1.8.0...authwomp-v1.8.1) (2026-12-17)


### Bug Fixes

* **authwomp:** give built assets a URL per release ([1271acb](https://github.com/wompland/wompland/commit/1271acb9bd904a8879a78ba012453da8a189e905))
* **authwomp:** give built assets a URL per release ([bfa68a1](https://github.com/wompland/wompland/commit/bfa68a154e2304868a7a1e1c3705aa4b02af7dd8))

## [1.8.0](https://github.com/wompland/wompland/compare/authwomp-v1.7.0...authwomp-v1.8.0) (2026-12-15)


### Features

* **authwomp:** answer prompt=none without showing a page ([697a6cb](https://github.com/wompland/wompland/commit/697a6cb613ad6c1273a3b2cd80e841a716531bc6))
* **authwomp:** parse the prompt parameter of authorization requests ([7761e3d](https://github.com/wompland/wompland/commit/7761e3d5d77b29397ff81a5d57300058dddf3418))
* **authwomp:** silent sign-in with prompt=none ([cedc190](https://github.com/wompland/wompland/commit/cedc1904d95a85c9921a5ae8488f739afeb3fbf3))

## [1.7.0](https://github.com/wompland/wompland/compare/authwomp-v1.6.0...authwomp-v1.7.0) (2026-12-15)


### Features

* **authwomp:** add a groups scope that puts group names in the claims ([392423f](https://github.com/wompland/wompland/commit/392423faac89a05b13d3ada6dfc9784951483c5d))
* **authwomp:** add the sender to a group after a template email is sent ([5a4534a](https://github.com/wompland/wompland/commit/5a4534a8a952a28554e8b209cccb88d33ab5a525))
* **authwomp:** ask for a username and email before continuing to an app ([920b8e6](https://github.com/wompland/wompland/commit/920b8e6153cd6cef8a05e66dcb6f38d3bb796441))
* **authwomp:** finish-your-account page, groups claim, join a group on send ([0ed4c69](https://github.com/wompland/wompland/commit/0ed4c6964f218efec5c0ea896fd7b1767a6bc6ad))
* **authwomp:** let admins delete and block accounts ([4943e63](https://github.com/wompland/wompland/commit/4943e6359efce3f3420c7624aaa2845d5a7a1e00))
* **authwomp:** let admins delete and block accounts ([5b3b9cb](https://github.com/wompland/wompland/commit/5b3b9cbb55d09091a0b17572c19d47a16b3ba836))
* **authwomp:** profile card with a primary email, and a page to change the username ([b145459](https://github.com/wompland/wompland/commit/b145459284225f072a12322ef0b80be614e12ff7))
* **authwomp:** refuse sign-in to blocked accounts ([e17c013](https://github.com/wompland/wompland/commit/e17c013a4123042bdb9aa233af9b06e9d2a72feb))
* **authwomp:** store blocked accounts and delete accounts with their data ([43cc0f7](https://github.com/wompland/wompland/commit/43cc0f7a1651e3844bb3cb14d8282bde94da5fb4))


### Bug Fixes

* **authwomp:** keep the welcome page's button enabled when the username field blurs unchanged ([dde6616](https://github.com/wompland/wompland/commit/dde66160003b3be3f0837d3e2b354fd767ed43ed))

## [1.6.0](https://github.com/wompland/wompland/compare/authwomp-v1.5.2...authwomp-v1.6.0) (2026-12-15)


### Features

* **authwomp:** email templates and POST /email/:key ([f6f36bf](https://github.com/wompland/wompland/commit/f6f36bf2a72aa0fd68eed26546e3d88489c99922))
* **authwomp:** let admins write email templates ([21c755e](https://github.com/wompland/wompland/commit/21c755eb1fc1c0c74a342964aa54ec1b6c5a6653))
* **authwomp:** let mailers send a reply-to address ([7fbfc18](https://github.com/wompland/wompland/commit/7fbfc180bc67f57590569917ef02a73b0f5e4743))
* **authwomp:** let other origins read Retry-After from POST /email/:key ([c057403](https://github.com/wompland/wompland/commit/c057403caefe9b65c95550a332131d3d0ae11c2c))
* **authwomp:** parse, check and render email templates ([6019d51](https://github.com/wompland/wompland/commit/6019d5147d2c989231d37e2241d14d6e755cedc9))
* **authwomp:** send admin-defined email templates with POST /email/:key ([00ee526](https://github.com/wompland/wompland/commit/00ee5263bdf0ff27fca2189cf18d18e56ffa7c3d))
* **authwomp:** store email templates and their sends ([469a9eb](https://github.com/wompland/wompland/commit/469a9eb59256c773c6709bf96f2c7c65a2c7e458))

## [1.5.2](https://github.com/wompland/wompland/compare/authwomp-v1.5.1...authwomp-v1.5.2) (2026-12-13)


### Bug Fixes

* **authwomp:** reserve the username riverwomp ([7eaa398](https://github.com/wompland/wompland/commit/7eaa3988f8494d51bafb113e3835cfc6a4e1a3da))

## [1.5.1](https://github.com/wompland/wompland/compare/authwomp-v1.5.0...authwomp-v1.5.1) (2026-12-13)


### Bug Fixes

* **authwomp:** never leave a new account without a sign-in ([799370e](https://github.com/wompland/wompland/commit/799370e75dd6906f05fa5b04d34fb0778abd73b5))

## [1.5.0](https://github.com/wompland/wompland/compare/authwomp-v1.4.0...authwomp-v1.5.0) (2026-12-12)


### Features

* **authwomp:** let people pick a unique username ([02b7915](https://github.com/wompland/wompland/commit/02b7915742dde861b91576311f5a241eb8bf1c7a))
* **authwomp:** let people pick a unique username ([712c68b](https://github.com/wompland/wompland/commit/712c68bcb9c89cd237535c9347bd09832b71c471))

## [1.4.0](https://github.com/wompland/wompland/compare/authwomp-v1.3.0...authwomp-v1.4.0) (2026-12-12)


### Features

* **authwomp:** send logs to OpenTelemetry ([1b6d80e](https://github.com/wompland/wompland/commit/1b6d80ea796842f628fa46c731d091e1cbc92670))
* send logs to OpenTelemetry ([f558865](https://github.com/wompland/wompland/commit/f558865c599b763d660dad79ab95d59c5d5ef962))

## [1.3.0](https://github.com/wompland/wompland/compare/authwomp-v1.2.0...authwomp-v1.3.0) (2026-12-12)


### Features

* **authwomp:** choose who may use each app with groups ([b3e7c80](https://github.com/wompland/wompland/commit/b3e7c800ee913aa248327f50bc08f2a6db8331e6))
* choose who may use each app with groups, and add an app menu ([233c735](https://github.com/wompland/wompland/commit/233c73571af0fc0bf4e2c10e8233a4b97304ec29))

## [1.2.0](https://github.com/wompland/wompland/compare/authwomp-v1.1.0...authwomp-v1.2.0) (2026-12-12)


### Features

* **authwomp:** let apps sign people out of WompLand ([3f08e53](https://github.com/wompland/wompland/commit/3f08e53b96ef73b2894d6832c68f5bca2da22be6))

## [1.1.0](https://github.com/wompland/wompland/compare/authwomp-v1.0.0...authwomp-v1.1.0) (2026-12-12)


### Features

* **authwomp:** send traces and metrics with OpenTelemetry ([6f5f02f](https://github.com/wompland/wompland/commit/6f5f02f1a14e674d71cf2c7ac1c5591a3d3203ca))


### Bug Fixes

* **authwomp:** let people retry at once when an email link cannot be sent ([62c3b32](https://github.com/wompland/wompland/commit/62c3b329e3d36c6e54a86ce820e5a88c3e4b9b88))
* **authwomp:** let people retry at once when an email link cannot be sent ([7a117d1](https://github.com/wompland/wompland/commit/7a117d1563efc639d7ab98910df810f52ef173af))

## 1.0.0 (2026-12-11)


### Features

* **authwomp:** add account resolution, authorize parsing, PKCE and claims ([bb0d327](https://github.com/wompland/wompland/commit/bb0d327180e23974c318ec4f91e50a4c35451e03))
* **authwomp:** add AuthWomp, the WompLand OIDC provider ([cfe07b0](https://github.com/wompland/wompland/commit/cfe07b0b9c23ce87e3396b56a337ec3a2df49434))
* **authwomp:** add passkeys from /account and sign in with them ([3795563](https://github.com/wompland/wompland/commit/379556378cb4ca07b9d5ed7edefdcea60b7ae854))
* **authwomp:** add the admin pages and build the brand styles with Vite ([bba3377](https://github.com/wompland/wompland/commit/bba33779a76646fcad22262ba9924d60b3ab2232))
* **authwomp:** add the Dockerfile, docs and release registration ([73667a0](https://github.com/wompland/wompland/commit/73667a082cb4fad8f207012a23ac7c16802e2c65))
* **authwomp:** let people change their display name, and drop preferred_username ([ca7c250](https://github.com/wompland/wompland/commit/ca7c250bfbe6ee9ca0ace97a4162cf12e168df89))
* **authwomp:** remove a way to sign in from /account ([bc0adbe](https://github.com/wompland/wompland/commit/bc0adbec5c1fe493bed94b3c916af2f39fd92512))
* **authwomp:** scaffold the OIDC provider with its store, signing key and discovery ([10991d9](https://github.com/wompland/wompland/commit/10991d9cbf84e8de851d7b88133d3e3f4e7ff6e0))
* **authwomp:** serve the authorization code flow with PKCE ([71161db](https://github.com/wompland/wompland/commit/71161db830ff44765f4ba22e1cc69ce820e1d03e))
* **authwomp:** sign in and add addresses with email links ([1d178b2](https://github.com/wompland/wompland/commit/1d178b2777a88e9e6cc2e21358439964095bcbba))
* **authwomp:** sign in with GitHub and WordPress.com, and link sign-ins ([c9f0478](https://github.com/wompland/wompland/commit/c9f0478552bcbc7f14e453d9da822e0e4344ab36))


### Bug Fixes

* **authwomp:** allow the console mailer only for a localhost issuer ([58512c6](https://github.com/wompland/wompland/commit/58512c63206c8e3945c8eed6709ba8a3dfa8f916))
* **authwomp:** answer malformed Basic credentials with invalid_client ([20eda10](https://github.com/wompland/wompland/commit/20eda101bd959f9c6a602efb1737b56171df2c93))
* **authwomp:** bind upstream sign-ins to the browser that started them ([f4aad8b](https://github.com/wompland/wompland/commit/f4aad8b21fb95defcec85a7eee76c6be550f8bff))
* **authwomp:** clear the sign-in binding only on its own callback ([38868a8](https://github.com/wompland/wompland/commit/38868a80a754318d27f12e4e50972c7ddbf44381))
* **authwomp:** limit how often email links are sent ([c8e44af](https://github.com/wompland/wompland/commit/c8e44af2197397a27fd2e6909aa9d55062463bb1))
* **authwomp:** require user verification for passkeys ([7709504](https://github.com/wompland/wompland/commit/7709504e8dbf4dc325367c12cd5431ca8a586136))
* **authwomp:** revoke the access token when a code is used again ([2956de4](https://github.com/wompland/wompland/commit/2956de475a0cab8a02445e822b572ff2fc8f76ac))
* **authwomp:** send security headers and a Content Security Policy ([c68f598](https://github.com/wompland/wompland/commit/c68f598a94e1cbcce40333415ab08a7cf93b5cc0))
* **authwomp:** show who an email link signs in as, and warn on other devices ([f0f842a](https://github.com/wompland/wompland/commit/f0f842af9ef71af04261ecb45a6c37f72cb3d622))
