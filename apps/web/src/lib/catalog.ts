import { CatalogSchema, type CatalogData } from '@kubepack/engine';
import rawCatalog from '../../public/data/v1/catalog.json';

let cached: CatalogData | null = null;

export function getCatalog(): CatalogData {
  if (!cached) {
    cached = CatalogSchema.parse(rawCatalog) as CatalogData;
  }
  return cached;
}
