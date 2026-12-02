import CatalogTabs from '../CatalogTabs';
import { COLLECTION_DOMAINS } from '../../collectionsDomains';

// Sub-navigation for the Maps section: maps, the location and region
// libraries, and collections. Delegates to the shared CatalogTabs bar every
// other catalog service uses, so the tab row looks identical everywhere.
const TABS = COLLECTION_DOMAINS.maps.tabs;

export default function MapsTabs({ sidebar = false }) {
  return <CatalogTabs tabs={TABS} sidebar={sidebar} />;
}
