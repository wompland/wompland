# Changelog

## [1.17.1](https://github.com/wompland/wompland/compare/tubewomp-v1.17.0...tubewomp-v1.17.1) (2027-01-02)


### Bug Fixes

* **oidc-client:** ask who is signed in at every page load ([#296](https://github.com/wompland/wompland/issues/296)) ([e1ecd94](https://github.com/wompland/wompland/commit/e1ecd943d04f2ca09eb7c319117dc1920dcffb8e))

## [1.17.0](https://github.com/wompland/wompland/compare/tubewomp-v1.16.0...tubewomp-v1.17.0) (2027-01-02)


### Features

* **styles:** share one set of styles between all womps ([#288](https://github.com/wompland/wompland/issues/288)) ([1d8c40a](https://github.com/wompland/wompland/commit/1d8c40a769d9767e56a7eb65a6f8250c44e90c60))
* **tubewomp:** give the pages the look of the other womps ([#290](https://github.com/wompland/wompland/issues/290)) ([d210d0f](https://github.com/wompland/wompland/commit/d210d0f042b3cdc04ddb13fb08c8fc60552c7d4e))

## [1.16.0](https://github.com/wompland/wompland/compare/tubewomp-v1.15.1...tubewomp-v1.16.0) (2026-12-30)


### Features

* **tubewomp:** look again for feeds that RiverWomp finds broken ([a976ead](https://github.com/wompland/wompland/commit/a976eadba3c586587961d9a12682001de95e8e4f))


### Bug Fixes

* **tubewomp:** find feeds that the listed page does not name ([eac6075](https://github.com/wompland/wompland/commit/eac60759d9c691b42c1cec0e31e634aeea34d48b))
* **tubewomp:** find feeds that the listed page does not name ([ae529da](https://github.com/wompland/wompland/commit/ae529daea8a4d386f84b2a7969da0e85bf1b00e4))
* **tubewomp:** follow feeds that moved, and pass over ones that are gone ([827c91a](https://github.com/wompland/wompland/commit/827c91adf00f2870e065266b3b2ab300921764ec))

## [1.15.1](https://github.com/wompland/wompland/compare/tubewomp-v1.15.0...tubewomp-v1.15.1) (2026-12-30)


### Bug Fixes

* limit requests, protect the TubeWomp admin and stop in time ([76dc33a](https://github.com/wompland/wompland/commit/76dc33a64304e1d16df8e5e443fa3de1d05ae6ec))
* **tubewomp:** protect the admin from other pages ([efebbb5](https://github.com/wompland/wompland/commit/efebbb5cee80f2d4e44faa0a8b2dcb73b6fff942))
* **tubewomp:** stop before Docker kills it ([924e279](https://github.com/wompland/wompland/commit/924e2793254e9f049c6586e2ebfc9cc56bed191f))

## [1.15.0](https://github.com/wompland/wompland/compare/tubewomp-v1.14.3...tubewomp-v1.15.0) (2026-12-23)


### Features

* **tubewomp:** sign in with your own OpenID Connect server ([98b0914](https://github.com/wompland/wompland/commit/98b09147a7831375d4dddeed56d7bb6c4b668057))

## [1.14.3](https://github.com/wompland/wompland/compare/tubewomp-v1.14.2...tubewomp-v1.14.3) (2026-12-23)


### Bug Fixes

* **tubewomp:** offer all of a person's OPML lists when one is empty ([db3850e](https://github.com/wompland/wompland/commit/db3850ee19e1aefb09728ff9742098a4bfe83efe))
* **tubewomp:** offer all of a person's OPML lists when one is empty ([e63870a](https://github.com/wompland/wompland/commit/e63870a887b1b87e2971248fb0b2ffc40783c243))

## [1.14.2](https://github.com/wompland/wompland/compare/tubewomp-v1.14.1...tubewomp-v1.14.2) (2026-12-23)


### Bug Fixes

* **tubewomp:** sign people in once they sign in at AuthWomp ([abd21dc](https://github.com/wompland/wompland/commit/abd21dc28a0d583543683105a7598a3a4e0692f3))

## [1.14.1](https://github.com/wompland/wompland/compare/tubewomp-v1.14.0...tubewomp-v1.14.1) (2026-12-22)


### Bug Fixes

* sign people out of every womp when they sign out ([e32d0f2](https://github.com/wompland/wompland/commit/e32d0f2f2472e0e3f02126f418f1f27d7b6bd376))
* **tubewomp:** sign people out when they sign out of AuthWomp ([4c19a4a](https://github.com/wompland/wompland/commit/4c19a4a8d30ecd7cea7f8f6634338b91857307cd))

## [1.14.0](https://github.com/wompland/wompland/compare/tubewomp-v1.13.0...tubewomp-v1.14.0) (2026-12-22)


### Features

* let a womp prove itself to AuthWomp with its own key ([5b3e83d](https://github.com/wompland/wompland/commit/5b3e83d17e6fd8f6f60a52532ecde93b21e9c016))
* let the womps describe themselves to AuthWomp ([aa74f2e](https://github.com/wompland/wompland/commit/aa74f2e581a24f38905a3ee7bba28a43f2c632fa))
* **tubewomp:** describe itself to AuthWomp ([0c8c86a](https://github.com/wompland/wompland/commit/0c8c86a5f8a4362cf08e5d44e95125c000010742))
* **tubewomp:** sign in with its own key ([da59d16](https://github.com/wompland/wompland/commit/da59d160196925e82bf2fa3c38329cd138c5fcb4))

## [1.13.0](https://github.com/wompland/wompland/compare/tubewomp-v1.12.0...tubewomp-v1.13.0) (2026-12-22)


### Features

* move the shared lists to the new tokens ([8840d12](https://github.com/wompland/wompland/commit/8840d1227334a8e52cc04868e0dc8b5031709b79))
* take only the new tokens for the shared lists ([5c80100](https://github.com/wompland/wompland/commit/5c80100f308a6c1eaed87e97c9d9d6f8ea3cf76e))
* **tubewomp:** take only tokens made for TubeWomp ([4c954d0](https://github.com/wompland/wompland/commit/4c954d064ab847a97aedeaa0daf10015df6775a6))
* **tubewomp:** take tokens made for TubeWomp ([6bc1eb8](https://github.com/wompland/wompland/commit/6bc1eb880a35b99ba576176061a9d0c7f8146685))

## [1.12.0](https://github.com/wompland/wompland/compare/tubewomp-v1.11.0...tubewomp-v1.12.0) (2026-12-20)


### Features

* **tubewomp:** run a pipe from one of its blocks ([836281e](https://github.com/wompland/wompland/commit/836281e9215ccf7d2462dcd55a3bff22418db03c))
* **tubewomp:** run a pipe from one of its blocks ([fbeec84](https://github.com/wompland/wompland/commit/fbeec848252a4d4683cc7e957db42b2e32aa325d))

## [1.11.0](https://github.com/wompland/wompland/compare/tubewomp-v1.10.1...tubewomp-v1.11.0) (2026-12-20)


### Features

* tell readers at once when an OPML list changes ([2a44119](https://github.com/wompland/wompland/commit/2a4411944cf467970bf000283cc4e721e463a8dd))
* **tubewomp:** tell readers at once when a published OPML list changes ([f5203cb](https://github.com/wompland/wompland/commit/f5203cb439a4a121bfe725de4956b8fd46195316))

## [1.10.1](https://github.com/wompland/wompland/compare/tubewomp-v1.10.0...tubewomp-v1.10.1) (2026-12-19)


### Bug Fixes

* **tubewomp:** decode character references in feed titles ([216832d](https://github.com/wompland/wompland/commit/216832d7e8b7ef30ef3e118f5e1929cd38e376ef))
* **tubewomp:** decode character references in feed titles ([d99c355](https://github.com/wompland/wompland/commit/d99c355d2d8985dfa2d1db48a3c3d9066e8c1374))

## [1.10.0](https://github.com/wompland/wompland/compare/tubewomp-v1.9.0...tubewomp-v1.10.0) (2026-12-15)


### Features

* **oidc-client:** sign people in silently when AuthWomp knows them ([21e8e79](https://github.com/wompland/wompland/commit/21e8e79457c48cc23c4f40e20b23a12f4c0ed10d))
* **tubewomp:** sign in people AuthWomp already knows ([266b83e](https://github.com/wompland/wompland/commit/266b83e07c57ca6deb533affcb34cf78875661e6))

## [1.9.0](https://github.com/wompland/wompland/compare/tubewomp-v1.8.0...tubewomp-v1.9.0) (2026-12-15)


### Features

* **tubewomp:** obey robots.txt and Crawl-delay when fetching pages ([a411b55](https://github.com/wompland/wompland/commit/a411b558218f1436ee0e1df55f40b0d5a38bf22e))
* **tubewomp:** show a homepage to visitors who aren't signed in ([c008a36](https://github.com/wompland/wompland/commit/c008a3694c244de8545119e88d4f2e5cca861a55))

## [1.8.0](https://github.com/wompland/wompland/compare/tubewomp-v1.7.0...tubewomp-v1.8.0) (2026-12-13)


### Features

* **tubewomp:** offer a person's published OPML lists to other womps ([4146573](https://github.com/wompland/wompland/commit/414657365a4d983e86d5afe97bea5b3e53733aff))

## [1.7.0](https://github.com/wompland/wompland/compare/tubewomp-v1.6.0...tubewomp-v1.7.0) (2026-12-12)


### Features

* **tubewomp:** move sign-out into the app menu ([b867185](https://github.com/wompland/wompland/commit/b8671850ba5a4a7dc1a2c5b283d7a0cce4d75cdd))


### Bug Fixes

* **tubewomp:** fit the admin on a phone ([250fc9a](https://github.com/wompland/wompland/commit/250fc9a9cb90fb4aa93ed3888dace860e3a3ae95))

## [1.6.0](https://github.com/wompland/wompland/compare/tubewomp-v1.5.0...tubewomp-v1.6.0) (2026-12-12)


### Features

* **tubewomp:** put usernames in published URLs ([9c46f6e](https://github.com/wompland/wompland/commit/9c46f6e6319ffd1105eb96ffd8ce9b94e91365df))
* **tubewomp:** put usernames in published URLs ([b8e7c40](https://github.com/wompland/wompland/commit/b8e7c40fe1713da9637e509d78df442550a1bce5))

## [1.5.0](https://github.com/wompland/wompland/compare/tubewomp-v1.4.0...tubewomp-v1.5.0) (2026-12-12)


### Features

* **tubewomp:** remember the feeds Discover feed finds ([2467278](https://github.com/wompland/wompland/commit/246727811d92f0ee359b446786c474fdb7b2e5ba))
* **tubewomp:** remember the feeds Discover feed finds ([c0319f3](https://github.com/wompland/wompland/commit/c0319f33da4249f9fd5c053ba44c92806e0f7160))
* **tubewomp:** show a log of what a run is doing ([9383827](https://github.com/wompland/wompland/commit/93838270d4dfdb38984eb9c41abd9cfea7bc0e2a))
* **tubewomp:** show a log of what a run is doing ([649e76e](https://github.com/wompland/wompland/commit/649e76e0909b974aee83cb579c5eb0b0754975be))
* **tubewomp:** show how far a run has got ([aaf8c86](https://github.com/wompland/wompland/commit/aaf8c86fc988e6d16cb7a249fb10fb64beeeed63))
* **tubewomp:** show how far a run has got ([f33d42c](https://github.com/wompland/wompland/commit/f33d42cf10fa605e0bfa6e0e36366571626c476b))
* **tubewomp:** stagger how long discovered feeds are remembered ([20ab25a](https://github.com/wompland/wompland/commit/20ab25ac142eb20d6400113953c28cec4daa9f84))
* **tubewomp:** stagger how long discovered feeds are remembered ([557353b](https://github.com/wompland/wompland/commit/557353b2aba8444c6fb6b91eac6d32f1011ed31b))
* **tubewomp:** stop runs by hand, and fail the ones that run out of time ([f1a9579](https://github.com/wompland/wompland/commit/f1a95797860f37a0c77724718173f5d663786dc2))
* **tubewomp:** stop runs by hand, and fail the ones that run out of time ([bd5f52c](https://github.com/wompland/wompland/commit/bd5f52c56d3adc2536a9acd066f27d900cb1fbd9))


### Bug Fixes

* **tubewomp:** keep the faults of fetched pages out of the log ([2f1d1e4](https://github.com/wompland/wompland/commit/2f1d1e4bc3cec5f347eb1a488951f72d42ccb87e))

## [1.4.0](https://github.com/wompland/wompland/compare/tubewomp-v1.3.0...tubewomp-v1.4.0) (2026-12-12)


### Features

* send logs to OpenTelemetry ([f558865](https://github.com/wompland/wompland/commit/f558865c599b763d660dad79ab95d59c5d5ef962))
* **tubewomp:** log each pipe run and send logs to OpenTelemetry ([8739edb](https://github.com/wompland/wompland/commit/8739edb41b28286c16ec2488f463f7e50c2f3deb))


### Bug Fixes

* **telemetry:** keep query strings out of fetch spans ([838c736](https://github.com/wompland/wompland/commit/838c7360b6976ae3405db5e981e718f7dab66a92))

## [1.3.0](https://github.com/wompland/wompland/compare/tubewomp-v1.2.1...tubewomp-v1.3.0) (2026-12-12)


### Features

* choose who may use each app with groups, and add an app menu ([233c735](https://github.com/wompland/wompland/commit/233c73571af0fc0bf4e2c10e8233a4b97304ec29))
* **tubewomp:** add an app menu and leave access to AuthWomp ([106ad5a](https://github.com/wompland/wompland/commit/106ad5ae3a1e2ca5562a60c2472a24476462ba2f))
* **tubewomp:** list the URLs in a column of a table ([2d5d70d](https://github.com/wompland/wompland/commit/2d5d70dd2550be75a1cfa95de167394a6371dc6c))
* **tubewomp:** list the URLs in a column of a table ([6cb4689](https://github.com/wompland/wompland/commit/6cb4689c5d814e7fab9e76987f3f3d25855a0a68))

## [1.2.1](https://github.com/wompland/wompland/compare/tubewomp-v1.2.0...tubewomp-v1.2.1) (2026-12-12)


### Bug Fixes

* **tubewomp:** fetch only public addresses ([7ff434c](https://github.com/wompland/wompland/commit/7ff434c450dac78c3d71ed547b1c5fbc6a40a030))
* **tubewomp:** fetch only public addresses ([789501c](https://github.com/wompland/wompland/commit/789501c8c12b5c260ce070621ba6bd7a0c5eddac))

## [1.2.0](https://github.com/wompland/wompland/compare/tubewomp-v1.1.0...tubewomp-v1.2.0) (2026-12-12)


### Features

* **tubewomp:** build a Docker image and deploy it to web01 ([11fa47a](https://github.com/wompland/wompland/commit/11fa47a202f014bc97882b79012345fdcca0c01a))
* **tubewomp:** give each person their own pipes ([a4dd997](https://github.com/wompland/wompland/commit/a4dd997eedb7c2ad5513244382a46dbcb1c51b54))
* **tubewomp:** publish under the owner's account id ([7ca872f](https://github.com/wompland/wompland/commit/7ca872fbf405cf36a93efeb7aaca50f0bd12d923))
* **tubewomp:** refuse to start without sign-in unless TUBEWOMP_OPEN=1 ([96d34be](https://github.com/wompland/wompland/commit/96d34be34548b14e00a88932a13e41f83aa7a784))

## [1.1.0](https://github.com/wompland/wompland/compare/tubewomp-v1.0.0...tubewomp-v1.1.0) (2026-12-12)


### Features

* **tubewomp:** sign in with AuthWomp and send traces and metrics ([0b423c9](https://github.com/wompland/wompland/commit/0b423c9fe86f2195289e084bae9f5bcc8cd21a61))

## 1.0.0 (2026-12-11)


### Features

* **tubewomp:** add the admin: pipe editor, runs and transformer catalog ([e3bd988](https://github.com/wompland/wompland/commit/e3bd988c8b254da3209552ac2033a516e0aab3f8))
* **tubewomp:** add the pipe core: formats, transformers, validation and engine ([26f8923](https://github.com/wompland/wompland/commit/26f8923a33d4ae9d5bcf21c142706051383a00ec))
* **tubewomp:** add the server: API, SQLite store, runner and triggers ([7f6e499](https://github.com/wompland/wompland/commit/7f6e4992cdedd0776b567171ed5ca9fc54ff88c4))
* **tubewomp:** judge published freshness by the last run and answer conditional GETs ([07fde86](https://github.com/wompland/wompland/commit/07fde8626f84530dcc23a3bae7e336fa5df213ec))
* **tubewomp:** lay pipes out top to bottom with a Tidy button ([49aed24](https://github.com/wompland/wompland/commit/49aed24eff1f864f2d777121a9347786e55d8f6c))
* **tubewomp:** let the editor set a block to stop when unchanged ([2468666](https://github.com/wompland/wompland/commit/2468666f2ce00466ceacc018ee1a2a4bc587e7fd))
* **tubewomp:** make Run obey stop-when-unchanged and add Run all ([d4465a6](https://github.com/wompland/wompland/commit/d4465a69588c1f5addd5dc15803aa37ce101f0aa))
* **tubewomp:** pipes, transformers and the admin editor ([a166773](https://github.com/wompland/wompland/commit/a166773749a48a7cffea85f4896c97e97c261dcf))
* **tubewomp:** revalidate fetched pages with conditional GET ([1bf9b0f](https://github.com/wompland/wompland/commit/1bf9b0f20f110fa779621a2b2041ac025ea16b09))
* **tubewomp:** stop a pipe when a block's output has not changed ([87f6014](https://github.com/wompland/wompland/commit/87f601411049b8455220c5c4f96a9eb29bceddad))
* **tubewomp:** title discovered subscriptions with the feed's own title ([a169004](https://github.com/wompland/wompland/commit/a169004bacd78905f6b4941c25b045c1c3e7d3ef))


### Bug Fixes

* **tubewomp:** fit the editor view after block ports load ([744635b](https://github.com/wompland/wompland/commit/744635b57442e614e723fee565eb6351a32e1fe4))
* **tubewomp:** name the network error when a fetch fails ([d23c32a](https://github.com/wompland/wompland/commit/d23c32afa6068a2d8d593bc52439f8d33e004587))
* **tubewomp:** stop the dev proxy from swallowing the admin's api.ts module ([f885c43](https://github.com/wompland/wompland/commit/f885c435c485149f0fa61d17cd4b110abcfc976c))
