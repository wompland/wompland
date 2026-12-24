/** Something that is wrong with a site, and not with SiteWomp. Its message is for the person. */
export class SiteProblem extends Error {
  override name = 'SiteProblem';
}
