# Changelog

## [1.10.1](https://github.com/wompland/wompland/compare/opmlwomp-v1.10.0...opmlwomp-v1.10.1) (2027-01-02)


### Bug Fixes

* **oidc-client:** ask who is signed in at every page load ([#296](https://github.com/wompland/wompland/issues/296)) ([e1ecd94](https://github.com/wompland/wompland/commit/e1ecd943d04f2ca09eb7c319117dc1920dcffb8e))

## [1.10.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.9.2...opmlwomp-v1.10.0) (2027-01-02)


### Features

* **opmlwomp:** show row actions as links and notices as alerts ([#291](https://github.com/wompland/wompland/issues/291)) ([a1dbeff](https://github.com/wompland/wompland/commit/a1dbeff11e826dfc8b0a1af8991da0488a892e5c))
* **styles:** share one set of styles between all womps ([#288](https://github.com/wompland/wompland/issues/288)) ([1d8c40a](https://github.com/wompland/wompland/commit/1d8c40a769d9767e56a7eb65a6f8250c44e90c60))

## [1.9.2](https://github.com/wompland/wompland/compare/opmlwomp-v1.9.1...opmlwomp-v1.9.2) (2026-12-30)


### Bug Fixes

* **opmlwomp:** answer open requests before stopping ([515b011](https://github.com/wompland/wompland/commit/515b0119d5299323c37153413e605bba302e8a12))

## [1.9.1](https://github.com/wompland/wompland/compare/opmlwomp-v1.9.0...opmlwomp-v1.9.1) (2026-12-27)


### Bug Fixes

* **opmlwomp:** say when a site refuses the connection ([52e29b1](https://github.com/wompland/wompland/commit/52e29b194d694a8d0bc96f9a50902426338e4b21))
* **opmlwomp:** say when a site refuses the connection ([13a210d](https://github.com/wompland/wompland/commit/13a210d6582aa4db8523fa20b41ed9c2f8727fb7))

## [1.9.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.8.0...opmlwomp-v1.9.0) (2026-12-23)


### Features

* link ReaderWomp and OpmlWomp lists to each other ([dfc113c](https://github.com/wompland/wompland/commit/dfc113c5c19b1cbb341a4b440ffd2e1fd8c86183))
* **opmlwomp:** link a list to the rivers and the reader that use it ([7624690](https://github.com/wompland/wompland/commit/76246906548513541473f9894436f4aa1bfb0702))

## [1.8.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.7.0...opmlwomp-v1.8.0) (2026-12-23)


### Features

* **opmlwomp:** sign in with your own OpenID Connect server ([e8108f2](https://github.com/wompland/wompland/commit/e8108f24b5c8990790111d12147aaeba5152aa3a))

## [1.7.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.6.0...opmlwomp-v1.7.0) (2026-12-23)


### Features

* **opmlwomp:** tell RiverWomp which of a person's lists are private ([c4c7d29](https://github.com/wompland/wompland/commit/c4c7d2919df1d4122baf3cb94e6bf028e5456974))

## [1.6.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.5.2...opmlwomp-v1.6.0) (2026-12-23)


### Features

* **opmlwomp:** keep a list private, and choose which womps may read it ([d3ddd64](https://github.com/wompland/wompland/commit/d3ddd645d160c783fe19d8564c6df7fee77724e0))
* **opmlwomp:** keep a list private, and choose which womps may read it ([23db75e](https://github.com/wompland/wompland/commit/23db75e02f00091afa98dbc463ca7e66433fcdd4))
* **opmlwomp:** let other womps read and change your lists for you ([80573cf](https://github.com/wompland/wompland/commit/80573cfacc055c8ce5dc4726d828e10785466bfe))
* **opmlwomp:** let other womps read and change your lists for you ([9aa1283](https://github.com/wompland/wompland/commit/9aa128367098fdbef217044b4839cae9c4247332))

## [1.5.2](https://github.com/wompland/wompland/compare/opmlwomp-v1.5.1...opmlwomp-v1.5.2) (2026-12-23)


### Bug Fixes

* **opmlwomp:** sign people in once they sign in at AuthWomp ([6d81bd6](https://github.com/wompland/wompland/commit/6d81bd62c7be189918fe673115c94694b41457d1))

## [1.5.1](https://github.com/wompland/wompland/compare/opmlwomp-v1.5.0...opmlwomp-v1.5.1) (2026-12-22)


### Bug Fixes

* **opmlwomp:** sign people out when they sign out of AuthWomp ([ca6c8a6](https://github.com/wompland/wompland/commit/ca6c8a6849022d1f85fb70572c0a88503cb9d6c6))
* sign people out of every womp when they sign out ([e32d0f2](https://github.com/wompland/wompland/commit/e32d0f2f2472e0e3f02126f418f1f27d7b6bd376))

## [1.5.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.4.0...opmlwomp-v1.5.0) (2026-12-22)


### Features

* let a womp prove itself to AuthWomp with its own key ([5b3e83d](https://github.com/wompland/wompland/commit/5b3e83d17e6fd8f6f60a52532ecde93b21e9c016))
* let the womps describe themselves to AuthWomp ([aa74f2e](https://github.com/wompland/wompland/commit/aa74f2e581a24f38905a3ee7bba28a43f2c632fa))
* **opmlwomp:** describe itself to AuthWomp ([d9b9bd7](https://github.com/wompland/wompland/commit/d9b9bd72e50544887dea4fb4eda47200319414bf))
* **opmlwomp:** sign in with its own key ([bd84a62](https://github.com/wompland/wompland/commit/bd84a62ea9fe984addb14c9abe996027dee008b8))

## [1.4.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.3.0...opmlwomp-v1.4.0) (2026-12-22)


### Features

* move the shared lists to the new tokens ([8840d12](https://github.com/wompland/wompland/commit/8840d1227334a8e52cc04868e0dc8b5031709b79))
* **opmlwomp:** take only tokens made for OpmlWomp ([a7782d1](https://github.com/wompland/wompland/commit/a7782d1ab9c7b364350742d81fd5e64742f4dad2))
* **opmlwomp:** take tokens made for OpmlWomp ([5330f76](https://github.com/wompland/wompland/commit/5330f761ef75b2cf1875c9852cd4fdf4628bab36))
* take only the new tokens for the shared lists ([5c80100](https://github.com/wompland/wompland/commit/5c80100f308a6c1eaed87e97c9d9d6f8ea3cf76e))

## [1.3.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.2.0...opmlwomp-v1.3.0) (2026-12-21)


### Features

* **opmlwomp:** show which feeds on a list are broken ([14897ec](https://github.com/wompland/wompland/commit/14897ecdd812dbc0c42c5aba833fb0de1523c165))
* **opmlwomp:** show which feeds on a list are broken ([f6befeb](https://github.com/wompland/wompland/commit/f6befeb6f28050874b8d590d3eb56706546ac4e3))

## [1.2.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.1.0...opmlwomp-v1.2.0) (2026-12-21)


### Features

* **opmlwomp:** add folders and included lists ([3301acd](https://github.com/wompland/wompland/commit/3301acd3d5c14a85a9589d67226cc084e6a5cbaf))
* **opmlwomp:** add folders and included lists ([a526061](https://github.com/wompland/wompland/commit/a5260614db7efc351c4e03dc019db2b74b0384b2))

## [1.1.0](https://github.com/wompland/wompland/compare/opmlwomp-v1.0.1...opmlwomp-v1.1.0) (2026-12-20)


### Features

* **opmlwomp:** tell readers at once when a list changes ([074c46e](https://github.com/wompland/wompland/commit/074c46ebe18a461415be97b58a6ef7561aec3eb6))
* tell readers at once when an OPML list changes ([2a44119](https://github.com/wompland/wompland/commit/2a4411944cf467970bf000283cc4e721e463a8dd))

## [1.0.1](https://github.com/wompland/wompland/compare/opmlwomp-v1.0.0...opmlwomp-v1.0.1) (2026-12-19)


### Bug Fixes

* **opmlwomp:** sign in people AuthWomp already knows ([6b4fb57](https://github.com/wompland/wompland/commit/6b4fb573735709964a10197679fb3c8cbb484de3))
* **opmlwomp:** sign in people AuthWomp already knows ([cfa293a](https://github.com/wompland/wompland/commit/cfa293a41b8d30b376c577bbda2e34d66b549d30))

## 1.0.0 (2026-12-19)


### Features

* **opmlwomp:** add OpmlWomp and offer its lists in RiverWomp ([ec84b45](https://github.com/wompland/wompland/commit/ec84b45f41bf99170b6b5f9894c94c8d9ceafeda))
* **opmlwomp:** add OpmlWomp, which manages OPML subscription lists ([ec2a923](https://github.com/wompland/wompland/commit/ec2a9232687f49b4ffc059268726500fd8a9b8ca))
* **opmlwomp:** share a person's lists with other womps ([71ecb4f](https://github.com/wompland/wompland/commit/71ecb4f29621196e0671637384ffad37beee6a33))


### Bug Fixes

* **opmlwomp:** read HTML titles of Atom feeds as text ([4aa92f1](https://github.com/wompland/wompland/commit/4aa92f18ec3bcbe229b3228c063a693ecddd12ef))
* **tubewomp:** decode character references in feed titles ([216832d](https://github.com/wompland/wompland/commit/216832d7e8b7ef30ef3e118f5e1929cd38e376ef))
