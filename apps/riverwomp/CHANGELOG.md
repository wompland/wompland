# Changelog

## [1.16.1](https://github.com/wompland/wompland/compare/riverwomp-v1.16.0...riverwomp-v1.16.1) (2027-01-02)


### Bug Fixes

* **oidc-client:** ask who is signed in at every page load ([#296](https://github.com/wompland/wompland/issues/296)) ([e1ecd94](https://github.com/wompland/wompland/commit/e1ecd943d04f2ca09eb7c319117dc1920dcffb8e))

## [1.16.0](https://github.com/wompland/wompland/compare/riverwomp-v1.15.2...riverwomp-v1.16.0) (2027-01-02)


### Features

* **riverwomp:** show row actions as links and give titles one size ([#292](https://github.com/wompland/wompland/issues/292)) ([b865f44](https://github.com/wompland/wompland/commit/b865f4488554173d3cf560a7bbd6d404a06049be))
* **styles:** share one set of styles between all womps ([#288](https://github.com/wompland/wompland/issues/288)) ([1d8c40a](https://github.com/wompland/wompland/commit/1d8c40a769d9767e56a7eb65a6f8250c44e90c60))

## [1.15.2](https://github.com/wompland/wompland/compare/riverwomp-v1.15.1...riverwomp-v1.15.2) (2026-12-30)


### Bug Fixes

* **riverwomp:** answer open requests before stopping ([fd600e0](https://github.com/wompland/wompland/commit/fd600e07eeed9873231969f1cb5752ce0bc1608c))

## [1.15.1](https://github.com/wompland/wompland/compare/riverwomp-v1.15.0...riverwomp-v1.15.1) (2026-12-27)


### Bug Fixes

* **riverwomp:** keep posts dated ahead from staying on top ([0c622fc](https://github.com/wompland/wompland/commit/0c622fc01eda69674bbd76d81363062f044a62cb))
* **riverwomp:** keep posts dated ahead from staying on top ([687ce08](https://github.com/wompland/wompland/commit/687ce08b5831f9a848f2667aeaf9b5651401c095))
* **riverwomp:** let a rewritten post come back after the sweep ([4ef63ce](https://github.com/wompland/wompland/commit/4ef63ce30f3fdafbdd09ce359fc2979966293a4c))

## [1.15.0](https://github.com/wompland/wompland/compare/riverwomp-v1.14.1...riverwomp-v1.15.0) (2026-12-27)


### Features

* **riverwomp:** play podcasts in the river, and date posts as their feed does ([a9716f2](https://github.com/wompland/wompland/commit/a9716f2c9aa7776de89358409df3a4ddcdc33ed1))
* **riverwomp:** play podcasts in the river, and date posts as their feed does ([02f4c06](https://github.com/wompland/wompland/commit/02f4c06a6ecdc6f2effa0d064e9ecdf04b8dc913))

## [1.14.1](https://github.com/wompland/wompland/compare/riverwomp-v1.14.0...riverwomp-v1.14.1) (2026-12-27)


### Bug Fixes

* **riverwomp:** decode numeric references in the HTML of posts ([fee5d2e](https://github.com/wompland/wompland/commit/fee5d2e0787edf36b6df967d5fb593851a631617))
* **riverwomp:** decode numeric references in the HTML of posts ([5139198](https://github.com/wompland/wompland/commit/5139198c66f86b002f1f30ba910f4eb3ccf9b309))

## [1.14.0](https://github.com/wompland/wompland/compare/riverwomp-v1.13.0...riverwomp-v1.14.0) (2026-12-26)


### Features

* **riverwomp:** give private rivers push updates too ([725dca7](https://github.com/wompland/wompland/commit/725dca7799c0bf4eb998a9c21937597e6d44d027))
* **riverwomp:** read a river's list and new feeds when a womp asks ([bdd38e7](https://github.com/wompland/wompland/commit/bdd38e7490c918b30f53e8596a2f70058959041e))


### Bug Fixes

* **riverwomp:** have a new feed's posts ready whatever other servers do ([f030d9f](https://github.com/wompland/wompland/commit/f030d9f0cebfb154f564d2a72d3d87670d560f1d))


### Performance Improvements

* **readerwomp:** show a new feed's posts as soon as it is added ([a853ef2](https://github.com/wompland/wompland/commit/a853ef204b4dfd5594d796dab73ea8f75852df53))

## [1.13.0](https://github.com/wompland/wompland/compare/riverwomp-v1.12.0...riverwomp-v1.13.0) (2026-12-23)


### Features

* link ReaderWomp and OpmlWomp lists to each other ([dfc113c](https://github.com/wompland/wompland/commit/dfc113c5c19b1cbb341a4b440ffd2e1fd8c86183))
* **riverwomp:** tell OpmlWomp which of a person's lists have rivers ([ce5cb1b](https://github.com/wompland/wompland/commit/ce5cb1bc263fed1d9b54c1a4bb83d6d46e0f59a2))

## [1.12.0](https://github.com/wompland/wompland/compare/riverwomp-v1.11.0...riverwomp-v1.12.0) (2026-12-23)


### Features

* **riverwomp:** sign in with your own OpenID Connect server ([5624a9e](https://github.com/wompland/wompland/commit/5624a9e9ae59b199e8305e24d3c8854b164915c1))

## [1.11.0](https://github.com/wompland/wompland/compare/riverwomp-v1.10.0...riverwomp-v1.11.0) (2026-12-23)


### Features

* **riverwomp:** follow your own private OpmlWomp list ([768ebde](https://github.com/wompland/wompland/commit/768ebde78cb411bf011f9ff1c6ccb662c4993b47))
* **riverwomp:** keep a river to yourself, or have another womp make one ([8e2041c](https://github.com/wompland/wompland/commit/8e2041cd4b10135580ee6a2471e77c4177c97695))
* **riverwomp:** let another womp copy every post of a river ([3b73cdc](https://github.com/wompland/wompland/commit/3b73cdc2c11488c34ff033034b2d5f9c0e911ae2))


### Bug Fixes

* **riverwomp:** give the full text of a post to a womp that copies it ([6bd8be1](https://github.com/wompland/wompland/commit/6bd8be1939378c4d378d7d140c309ebb4fc1a384))

## [1.10.0](https://github.com/wompland/wompland/compare/riverwomp-v1.9.2...riverwomp-v1.10.0) (2026-12-23)


### Features

* **riverwomp:** keep feed icons here, so no page tells who reads what ([f363bbd](https://github.com/wompland/wompland/commit/f363bbd769aac7cfdabf0af63a76f814a0e6cc01))
* **riverwomp:** keep feed icons here, so no page tells who reads what ([aff7203](https://github.com/wompland/wompland/commit/aff7203c3b6fb9a00e646630a37072ec74539226))

## [1.9.2](https://github.com/wompland/wompland/compare/riverwomp-v1.9.1...riverwomp-v1.9.2) (2026-12-23)


### Bug Fixes

* **riverwomp:** sign people in once they sign in at AuthWomp ([d681b2c](https://github.com/wompland/wompland/commit/d681b2c2040db1bc82a2262eb366ee9dc85cf25a))

## [1.9.1](https://github.com/wompland/wompland/compare/riverwomp-v1.9.0...riverwomp-v1.9.1) (2026-12-22)


### Bug Fixes

* **riverwomp:** sign people out when they sign out of AuthWomp ([074e6e1](https://github.com/wompland/wompland/commit/074e6e178987179780adf5cd00ac486e77fd2b8d))
* sign people out of every womp when they sign out ([e32d0f2](https://github.com/wompland/wompland/commit/e32d0f2f2472e0e3f02126f418f1f27d7b6bd376))

## [1.9.0](https://github.com/wompland/wompland/compare/riverwomp-v1.8.0...riverwomp-v1.9.0) (2026-12-22)


### Features

* let a womp prove itself to AuthWomp with its own key ([5b3e83d](https://github.com/wompland/wompland/commit/5b3e83d17e6fd8f6f60a52532ecde93b21e9c016))
* let the womps describe themselves to AuthWomp ([aa74f2e](https://github.com/wompland/wompland/commit/aa74f2e581a24f38905a3ee7bba28a43f2c632fa))
* **riverwomp:** describe itself to AuthWomp ([2c2f350](https://github.com/wompland/wompland/commit/2c2f350e2fc62fb786f3c1b1f920a8c8b7fb2cbc))
* **riverwomp:** sign in with its own key ([ffb1c9c](https://github.com/wompland/wompland/commit/ffb1c9c8b9d15f1dceb545705847b5d2ed03f348))

## [1.8.0](https://github.com/wompland/wompland/compare/riverwomp-v1.7.0...riverwomp-v1.8.0) (2026-12-22)


### Features

* move the shared lists to the new tokens ([8840d12](https://github.com/wompland/wompland/commit/8840d1227334a8e52cc04868e0dc8b5031709b79))
* **riverwomp:** ask other womps for lists with a token for each ([c29fc00](https://github.com/wompland/wompland/commit/c29fc007c25855360ac36c719c5ad9382a4fd586))

## [1.7.0](https://github.com/wompland/wompland/compare/riverwomp-v1.6.0...riverwomp-v1.7.0) (2026-12-21)


### Features

* **opmlwomp:** show which feeds on a list are broken ([14897ec](https://github.com/wompland/wompland/commit/14897ecdd812dbc0c42c5aba833fb0de1523c165))
* **riverwomp:** show a river's newest posts however old they are ([98b6204](https://github.com/wompland/wompland/commit/98b620465dd2a9cc56b4f352e89661b46e98845c))
* **riverwomp:** show one folder of a river ([c2478e1](https://github.com/wompland/wompland/commit/c2478e172095a20b53a9b36e5dadd1236af6572b))
* **riverwomp:** show one folder of a river ([3ace730](https://github.com/wompland/wompland/commit/3ace7301ec85558aad334da3290d6abe153caaa6))
* **riverwomp:** tell other womps which addresses are broken ([9f4f5ba](https://github.com/wompland/wompland/commit/9f4f5ba79d41a3096ff0c7624eb7b5b9abb922cb))

## [1.6.0](https://github.com/wompland/wompland/compare/riverwomp-v1.5.3...riverwomp-v1.6.0) (2026-12-21)


### Features

* **riverwomp:** read links to OPML files as included lists ([44f5fbe](https://github.com/wompland/wompland/commit/44f5fbe7af94a89f34fd8cbe639a58ef392f0774))
* **riverwomp:** read links to OPML files as included lists ([5f11753](https://github.com/wompland/wompland/commit/5f11753da2b0a5c5649b0087dffa6c13227c7a21))

## [1.5.3](https://github.com/wompland/wompland/compare/riverwomp-v1.5.2...riverwomp-v1.5.3) (2026-12-20)


### Bug Fixes

* **riverwomp:** show right-to-left posts in their own direction ([57e1577](https://github.com/wompland/wompland/commit/57e1577ba230404751077227c8a07e693329cb1c))
* **riverwomp:** show right-to-left posts in their own direction ([758ddda](https://github.com/wompland/wompland/commit/758ddda91173bb5bf3f5c30cafcfdecc422d29e1))

## [1.5.2](https://github.com/wompland/wompland/compare/riverwomp-v1.5.1...riverwomp-v1.5.2) (2026-12-20)


### Bug Fixes

* **riverwomp:** mark keyboard focus on the blogroll's row ([71cabcc](https://github.com/wompland/wompland/commit/71cabcc0677fcd2f4b2bea931ef870f5b5beede3))
* **riverwomp:** mark keyboard focus on the blogroll's row ([ebf19f3](https://github.com/wompland/wompland/commit/ebf19f39e5e1b4d024b44d29501a501355654d65))

## [1.5.1](https://github.com/wompland/wompland/compare/riverwomp-v1.5.0...riverwomp-v1.5.1) (2026-12-20)


### Bug Fixes

* **riverwomp:** hide an embed's fallback content while it loads ([983ad22](https://github.com/wompland/wompland/commit/983ad22f19dc50d1846d83f002aa92bcbf47b5ac))
* **riverwomp:** hide an embed's fallback content while it loads ([c13ece4](https://github.com/wompland/wompland/commit/c13ece41c44537ba1610bcf1f58dae2668e53318))

## [1.5.0](https://github.com/wompland/wompland/compare/riverwomp-v1.4.1...riverwomp-v1.5.0) (2026-12-19)


### Features

* **riverwomp:** keep a page's own content until an embed loads ([081270f](https://github.com/wompland/wompland/commit/081270ff4bbb79021b17cb388a69563eed9e26c8))
* **riverwomp:** keep a page's own content until an embed loads ([842078f](https://github.com/wompland/wompland/commit/842078f0b284934319e3a6bdec1141798a94d1e3))

## [1.4.1](https://github.com/wompland/wompland/compare/riverwomp-v1.4.0...riverwomp-v1.4.1) (2026-12-19)


### Bug Fixes

* **riverwomp:** decode numeric references in feed and list links ([9f403c8](https://github.com/wompland/wompland/commit/9f403c87577b04d5d508a824bc94c7cbf725955e))
* **riverwomp:** decode numeric references in feed and list links ([6695f1c](https://github.com/wompland/wompland/commit/6695f1c84513a1fccd9888ac99e50ffcabdceceb))

## [1.4.0](https://github.com/wompland/wompland/compare/riverwomp-v1.3.1...riverwomp-v1.4.0) (2026-12-19)


### Features

* **opmlwomp:** add OpmlWomp and offer its lists in RiverWomp ([ec84b45](https://github.com/wompland/wompland/commit/ec84b45f41bf99170b6b5f9894c94c8d9ceafeda))
* **riverwomp:** offer OpmlWomp lists on the Add river page ([b970378](https://github.com/wompland/wompland/commit/b9703788d31c111cd37c709aeaab7a0c1f1139b4))

## [1.3.1](https://github.com/wompland/wompland/compare/riverwomp-v1.3.0...riverwomp-v1.3.1) (2026-12-17)


### Bug Fixes

* **riverwomp:** give built assets a URL per release ([4db15ea](https://github.com/wompland/wompland/commit/4db15ea9e1701df1d829b3a7c8909a3f61170245))
* **riverwomp:** give built assets a URL per release ([23e4c71](https://github.com/wompland/wompland/commit/23e4c71b066f5d5acb347d9d957f9a6edc0fa2a0))

## [1.3.0](https://github.com/wompland/wompland/compare/riverwomp-v1.2.1...riverwomp-v1.3.0) (2026-12-17)


### Features

* **riverwomp:** show how to embed a river or blogroll ([19a1d8a](https://github.com/wompland/wompland/commit/19a1d8add578af16d23e8762feec7d13e1ef297d))
* **riverwomp:** show how to embed a river or blogroll ([b103a13](https://github.com/wompland/wompland/commit/b103a137bd63d3bcf9ac3531aa01a884316e4c83))

## [1.2.1](https://github.com/wompland/wompland/compare/riverwomp-v1.2.0...riverwomp-v1.2.1) (2026-12-17)


### Bug Fixes

* **riverwomp:** show who is signed in on public river pages ([4575932](https://github.com/wompland/wompland/commit/457593281758564353beb5983618222dd32d38a0))
* **riverwomp:** show who is signed in on public river pages ([0ad1c65](https://github.com/wompland/wompland/commit/0ad1c658ce31e8a2ccbb50c29fca04abdbca156d))

## [1.2.0](https://github.com/wompland/wompland/compare/riverwomp-v1.1.0...riverwomp-v1.2.0) (2026-12-15)


### Features

* **oidc-client:** sign people in silently when AuthWomp knows them ([21e8e79](https://github.com/wompland/wompland/commit/21e8e79457c48cc23c4f40e20b23a12f4c0ed10d))
* **riverwomp:** sign in people AuthWomp already knows ([20812da](https://github.com/wompland/wompland/commit/20812da3c44adc95372ce97702f8d62bfb8bb3e8))

## [1.1.0](https://github.com/wompland/wompland/compare/riverwomp-v1.0.2...riverwomp-v1.1.0) (2026-12-15)


### Features

* **riverwomp:** show a homepage to visitors who aren't signed in ([5d31d5c](https://github.com/wompland/wompland/commit/5d31d5c05bf1466fdb6d09a6e48ae5397fe8e8a3))
* **riverwomp:** treat a permanently redirected feed as one feed ([1a84583](https://github.com/wompland/wompland/commit/1a84583a18d28bb6cecd69c1f6732cb7679c8743))
* **riverwomp:** treat a permanently redirected feed as one feed ([6a6ac51](https://github.com/wompland/wompland/commit/6a6ac51614fd9249f437aff7f4d84eb5462adf18))


### Bug Fixes

* **riverwomp:** send RiverWomp's user agent to TubeWomp ([5344d59](https://github.com/wompland/wompland/commit/5344d59d861ea0885f84d0fe87ed65cf05a0379d))
* **riverwomp:** stop polling a feed that answers 410 Gone ([b272519](https://github.com/wompland/wompland/commit/b272519a510ebb396c95b8b3c56ad801dff3ac3c))
* **riverwomp:** stop polling a feed that answers 410 Gone ([06abd79](https://github.com/wompland/wompland/commit/06abd7959be836b5058230c6dc2f66f20de6dd5d)), refs [#61](https://github.com/wompland/wompland/issues/61)

## [1.0.2](https://github.com/wompland/wompland/compare/riverwomp-v1.0.1...riverwomp-v1.0.2) (2026-12-14)


### Bug Fixes

* **riverwomp:** keep feed checks out of telemetry ([3a6c67d](https://github.com/wompland/wompland/commit/3a6c67d0375a8a23a77da22d350090af07f6a96b))

## [1.0.1](https://github.com/wompland/wompland/compare/riverwomp-v1.0.0...riverwomp-v1.0.1) (2026-12-14)


### Bug Fixes

* **riverwomp:** stop sending a metric series for every feed's host ([ce1598c](https://github.com/wompland/wompland/commit/ce1598cd2873bb0cc0739dbe9c64bc45443f87b0))
* **telemetry:** count fetches to every host in one series ([721b27a](https://github.com/wompland/wompland/commit/721b27a466378e4e7d83b8caaab59edb95415e3c))

## 1.0.0 (2026-12-13)


### Features

* **riverwomp:** build an image and describe its stack on web01 ([93c0e5b](https://github.com/wompland/wompland/commit/93c0e5b026d7b6a6c3554250488db7c732bc5452))
* **riverwomp:** build the brand's styles and an app menu ([a6b57f2](https://github.com/wompland/wompland/commit/a6b57f2a2b9cfa6972db36d9aac91ebf71f637ce))
* **riverwomp:** keep each person's rivers and username ([83e92be](https://github.com/wompland/wompland/commit/83e92be35f3c5a58f0562ce544dffa50aa0c1f23))
* **riverwomp:** let people manage their rivers behind AuthWomp sign-in ([f32dac9](https://github.com/wompland/wompland/commit/f32dac91869d832d78f70aa39e9558275ab6deaa))
* **riverwomp:** offer the lists a person publishes on TubeWomp ([3b4b2d0](https://github.com/wompland/wompland/commit/3b4b2d063917fb2f42332981ea6cf2313c984de9))
* **riverwomp:** serve each person's rivers under /r/&lt;username&gt;/ ([e516b5e](https://github.com/wompland/wompland/commit/e516b5e7330ba2e2ce1398fe30a262e58a89a434))
* **riverwomp:** take settings, logs and traces the way other womps do ([4d7bf64](https://github.com/wompland/wompland/commit/4d7bf64286affd816b3362ff24345f8d8c6f88b3))


### Bug Fixes

* **riverwomp:** show the sign-in service's address in the startup log ([bb31753](https://github.com/wompland/wompland/commit/bb3175378ee6d78fd6f6940fae77fdf3bdc2e8cb))
