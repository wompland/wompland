# Changelog

## [1.6.1](https://github.com/wompland/wompland/compare/readerwomp-v1.6.0...readerwomp-v1.6.1) (2027-01-02)


### Bug Fixes

* **oidc-client:** ask who is signed in at every page load ([#296](https://github.com/wompland/wompland/issues/296)) ([e1ecd94](https://github.com/wompland/wompland/commit/e1ecd943d04f2ca09eb7c319117dc1920dcffb8e))

## [1.6.0](https://github.com/wompland/wompland/compare/readerwomp-v1.5.2...readerwomp-v1.6.0) (2027-01-02)


### Features

* **readerwomp:** use the links and notices of the other womps ([#294](https://github.com/wompland/wompland/issues/294)) ([017f7c5](https://github.com/wompland/wompland/commit/017f7c5d6e0e8230f93b272c50413b135fe1a4b6))
* **styles:** share one set of styles between all womps ([#288](https://github.com/wompland/wompland/issues/288)) ([1d8c40a](https://github.com/wompland/wompland/commit/1d8c40a769d9767e56a7eb65a6f8250c44e90c60))

## [1.5.2](https://github.com/wompland/wompland/compare/readerwomp-v1.5.1...readerwomp-v1.5.2) (2026-12-30)


### Bug Fixes

* **readerwomp:** answer open requests before stopping ([499c3a4](https://github.com/wompland/wompland/commit/499c3a4fb7d05a478a87e1ddf0c6946687a08151))

## [1.5.1](https://github.com/wompland/wompland/compare/readerwomp-v1.5.0...readerwomp-v1.5.1) (2026-12-26)


### Bug Fixes

* **readerwomp:** have the posts of a feed as soon as an app adds it ([98a9e6f](https://github.com/wompland/wompland/commit/98a9e6fb8e13329ad8fd6a19723401cd1837bd12))
* **readerwomp:** tell RiverWomp which feed an app added ([ae7780c](https://github.com/wompland/wompland/commit/ae7780c6f4e24246bd0ba9fc2e1d45d71fc9e5ad))


### Performance Improvements

* **readerwomp:** show a new feed's posts as soon as it is added ([a853ef2](https://github.com/wompland/wompland/commit/a853ef204b4dfd5594d796dab73ea8f75852df53))

## [1.5.0](https://github.com/wompland/wompland/compare/readerwomp-v1.4.0...readerwomp-v1.5.0) (2026-12-24)


### Features

* **authwomp:** treat WompLand's own womps as one app ([ab53a67](https://github.com/wompland/wompland/commit/ab53a673d3a34e85b78c422d2e60474d2477058b))
* **readerwomp:** start setup at choosing a list ([95bd037](https://github.com/wompland/wompland/commit/95bd03718055924002a4500ab623f86ca07d1780)), refs [#207](https://github.com/wompland/wompland/issues/207)


### Bug Fixes

* connect only the person who is signed in to the womp ([f62aa41](https://github.com/wompland/wompland/commit/f62aa41bd47d97b12fa2cace4db69b0d786ad41b))
* **readerwomp:** say why connecting again did not work ([411de49](https://github.com/wompland/wompland/commit/411de492c23c71657c66b4cba6ac56ad815e1e2f))

## [1.4.0](https://github.com/wompland/wompland/compare/readerwomp-v1.3.0...readerwomp-v1.4.0) (2026-12-23)


### Features

* link ReaderWomp and OpmlWomp lists to each other ([dfc113c](https://github.com/wompland/wompland/commit/dfc113c5c19b1cbb341a4b440ffd2e1fd8c86183))
* **readerwomp:** change the list in OpmlWomp instead of on a page here ([adaa926](https://github.com/wompland/wompland/commit/adaa9267656f8b625d43df4836c29700464921cf))

## [1.3.0](https://github.com/wompland/wompland/compare/readerwomp-v1.2.0...readerwomp-v1.3.0) (2026-12-23)


### Features

* **readerwomp:** show what was read elsewhere on a page that is open ([603bbda](https://github.com/wompland/wompland/commit/603bbdad6b46d5ae916185166dd53de4e5fa38e6))


### Bug Fixes

* **readerwomp:** open and close folders only with their arrow ([1039f03](https://github.com/wompland/wompland/commit/1039f0392cb3e584ff6d90388d0f0aac281416c4))

## [1.2.0](https://github.com/wompland/wompland/compare/readerwomp-v1.1.0...readerwomp-v1.2.0) (2026-12-23)


### Features

* **readerwomp:** say when the sign-in server cannot connect ReaderWomp ([9c112b2](https://github.com/wompland/wompland/commit/9c112b27789304bff4b62de538e0766039a8aa95))

## [1.1.0](https://github.com/wompland/wompland/compare/readerwomp-v1.0.0...readerwomp-v1.1.0) (2026-12-23)


### Features

* **readerwomp:** add, move, rename and remove feeds on the web ([f616056](https://github.com/wompland/wompland/commit/f616056770aaef1c97a8a5cecf96d1edab38b14a))
* **readerwomp:** find posts that are missing, with a script that reads the original feeds ([adca54c](https://github.com/wompland/wompland/commit/adca54cee3a8dac152af95e37f59e2df23a9885d))
* **readerwomp:** read your feeds in NetNewsWire, with an app password ([6aa35ed](https://github.com/wompland/wompland/commit/6aa35ed8ee484e1c9a3508333f9dcb48678ac90b))

## 1.0.0 (2026-12-23)


### Features

* **readerwomp:** add ReaderWomp, where a person connects a list to read ([45a28dc](https://github.com/wompland/wompland/commit/45a28dc506575481ce1a32238b59684104594664))
* **readerwomp:** have RiverWomp follow your list, and land in a reader that fills ([531bf23](https://github.com/wompland/wompland/commit/531bf23a1aae7798908f697efcb29ae9a1b22922))
* **readerwomp:** keep everyone's posts, with what is read and starred ([c3581cb](https://github.com/wompland/wompland/commit/c3581cbd3b1b176366eee07c1a291554693304af))
* **readerwomp:** read your feeds on the web, on a phone and a computer ([4450d52](https://github.com/wompland/wompland/commit/4450d52dfc0b2af5565c711e79106fdf25dc42af))
