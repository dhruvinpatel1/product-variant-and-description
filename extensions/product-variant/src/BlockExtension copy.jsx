import {
  reactExtension,
  useApi,
  Button,
  Box,
  AdminBlock,
  Link,
  Banner
} from '@shopify/ui-extensions-react/admin';
import { useEffect, useState } from 'react';

// The target used here must match the target used in the extension's toml file (./shopify.extension.toml)
// const TARGET = 'admin.product-details.block.render';
const TARGET = 'admin.product-details.block.render';


export default reactExtension(TARGET, () => <App />);

function App() {
  const { data } = useApi(TARGET);
  const productId = data?.selected?.[0]?.id;
  const productLink = productId.split('/')
  const [collection, setCollection] = useState(null);
  console.log()


  const shopifyFetch = async (query, variables = {}) => {
    const response = await fetch('shopify:admin/api/graphql.json', {
      method: 'POST',
      body: JSON.stringify({ query, variables }),
    });
    return response.json();
  };


  // ✅ Get product's collection Value once on ProductID load
  const fetchProductCollection = async (productId) => {
    if (!productId) return null;
    const productQuery = `
    query {
      product(id: "${productId}") {
        collections(first: 1) {
          nodes {
            handle
            id
          }
        }
      }
    }
  `;

    try {
      const result = await shopifyFetch(productQuery);
      const collectionHandle = result?.data?.product?.collections?.nodes?.[0]?.handle || "";

      return { collectionHandle };
    } catch (error) {
      console.error("Error fetching product collection:", error);
      throw new Error("Unable to fetch product collection");
    }
  };

  useEffect(() => {
    if (!productId) return;
    const loadMetafields = async () => {
      try {
        const { collectionHandle } = await fetchProductCollection(productId);
        setCollection(collectionHandle);
      } catch (err) {
        console.error(err);
      }
    };

    loadMetafields();
  }, [productId]);


  return (
    <AdminBlock title="Product Variant">
      <Box padding="base">
        {collection ? (
          <Link to={`/app/product-variant/${productLink[productLink.length - 1]}`}>
            <Button variant="primary">
              Click to Add or Edit Product Variant
            </Button>
          </Link>
        ) : (
          <Banner status="warning" title="No Collection Assigned">
            This product is not assigned to any collection. Please assign it to a collection to manage product variants.
          </Banner>
        )}
      </Box>
    </AdminBlock>
  );
}