import {
    Page,
    Layout,
    Card,
    Select,
    Button,
    Banner,
    Frame,
    BlockStack,
    InlineStack,
    Divider,
    Text,
    TextField,
    Box,
    Spinner,
} from "@shopify/polaris";
import {
    useLoaderData,
    useActionData,
    Form,
    useNavigation,
    useFetcher,
    data
} from "@remix-run/react";
import { authenticate } from "../shopify.server"; // from Shopify Remix app template
import { useEffect, useState } from "react";

const getRequiredFields = (collectionHandle) => {
    const defaultFields = ["Group Name", "Style", "Metal"];
    if (collectionHandle === "engagement-ring") {
        return [...defaultFields, "Shape"];
    }
    return defaultFields;
};

export const loader = async ({ params, request }) => {
    const { id } = params;
    const { admin, session } = await loadCriticalData({ request });
    const storeName = session.shop.replace('.myshopify.com', '')
    const productId = `gid://shopify/Product/${id}`;

    // 1. Get metafield definitions
    const defsRes = await admin.graphql(
        `#graphql
        query GetMetafieldDefinitions {
        metafieldDefinitions(first: 100, ownerType: PRODUCT) {
            edges {
            node {
                id
                name
                validations {
                name
                value
                }
            }
            }
        }
        }
    `
    );

    const defsJson = await defsRes.json();
    const definitions = defsJson?.data?.metafieldDefinitions?.edges?.map(
        (edge) => edge.node
    );



    // 2. Get product's existing metafields and collection
    const prodRes = await admin.graphql(
        `#graphql
        query GetProductData($id: ID!) {
        product(id: $id) {
            collections(first: 1) {
            nodes {
                handle
                id
            }
            }
            metafields(namespace: "custom", first: 10) {
            nodes {
                key
                value
            }
            }
        }
        }
        `,
        {
            variables: {
                id: productId,
            },
        }
    );

    const proJson = await prodRes.json();
    const metafields = proJson.data?.product?.metafields?.nodes || [];
    const collectionHandle = proJson?.data?.product?.collections?.nodes?.[0]?.handle || "";
    const collection_id = proJson?.data?.product?.collections?.nodes?.[0]?.id || "";

    // 3. Get product_description metafield from 'productdata' namespace
    const descRes = await admin.graphql(
        `#graphql
        query Product($id: ID!) {
            product(id: $id) {
            id
            title
            metafield(namespace: "custom", key: "product_description") {
                value
            }
            }
        }`,
        {
            variables: { id: productId },
        }
    );

    const descJson = await descRes.json();
    const productData = descJson?.data?.product;


    // Get required fields based on the collection handle
    const neededFields = getRequiredFields(collectionHandle);

    // Build initialValues object dynamically
    const initialValues = neededFields.reduce((acc, label) => {
        acc[label] = "";
        return acc;
    }, {});

    metafields.forEach((mf) => {
        const label = Object.keys(initialValues).find(
            (k) => mf.key === k.toLowerCase().replace(/ /g, "_")
        );
        if (label) initialValues[label] = mf.value;
    });


    const selectedDefs = definitions.filter((def) =>
        neededFields.includes(def.name)
    );

    const choicesMap = {};
    selectedDefs.forEach((def) => {
        const choiceVal = def.validations.find((v) => v.name === "choices");
        choicesMap[def.name] = choiceVal ? JSON.parse(choiceVal.value) : [];
    });

    return {
        productId,
        choicesMap,
        initialValues,
        collectionHandle,
        collection_id,
        storeName,
        id,
        productData
    };
};

async function loadCriticalData({ request }) {
    const { admin, session } = await authenticate.admin(request);
    return { admin, session };
}

export const action = async ({ request }) => {
    const { admin } = await loadCriticalData({ request });
    const form = await request.formData();
    const productId = form.get("productId");
    const collectionHandle = form.get("collectionHandle");
    const collectionId = form.get("collectionId");
    const productDescriptionRaw = form.get("metafieldData");

    const requiredFields = getRequiredFields(collectionHandle);

    // ✅ Dynamically build formValues
    const formValues = {};
    for (const field of requiredFields) {
        formValues[field] = form.get(field);
    }

    // ❌ Check for missing required fields
    const missing = requiredFields.filter((f) => !formValues[f]);
    if (missing.length > 0) {
        return data(
            {
                status: "error",
                error: `Missing fields: ${missing.join(", ")}`,
            },
            { status: 400 }
        );
    }

    // Check for duplicate product
    const queryFilters = requiredFields
        .map((key) => `metafields.custom.${key.toLowerCase().replace(/\s/g, "_")}:'${formValues[key]}'`)
        .join(" AND ");

    const dupRes = await admin.graphql(
        `#graphql
        query CheckDuplicateProduct($query: String!, $collectionId: ID!) {
            products(first: 100, query: $query) {
            edges {
                node {
                id
                inCollection(id: $collectionId)
                }
            }
            }
        }
        `,
        {
            variables: {
                query: queryFilters,
                collectionId,
            },
        }
    );

    const dupResJSON = await dupRes.json();

    const isDuplicate = dupResJSON.data.products.edges.some(
        (edge) => edge.node.inCollection &&
            edge.node.id !== productId
    );

    if (isDuplicate) {
        return data(
            {
                status: "error",
                error: "A product with the same variation already exists.",
            },
            { status: 400 }
        );
    }

    // 📝 Prepare metafields to save
    const metafields = requiredFields.map((label) => ({
        ownerId: productId,
        namespace: "custom",
        key: label.toLowerCase().replace(/\s/g, "_"),
        type: "single_line_text_field",
        value: formValues[label],
    }));

    const saveMetafields = await admin.graphql(
        `#graphql
        mutation MetafieldsSet($metafields: [MetafieldsSetInput!]!) {
            metafieldsSet(metafields: $metafields) {
                metafields {
                    id
                    namespace
                    key
                    value
                }
                userErrors {
                    field
                    message
                }
            }
        }`,
        {
            variables: { metafields },
        }
    );

    const saveMetafieldsJSON = await saveMetafields.json()

    const errors = saveMetafieldsJSON.data.metafieldsSet.userErrors;
    if (errors.length > 0) {
        return data(
            {
                status: "error",
                error: errors.map((e) => e.message).join(", "),
            },
            { status: 400 }
        );
    }

    const descRes = await admin.graphql(
        `#graphql
      mutation SetProductDescription($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) {
          metafields {
            id
            key
            value
          }
          userErrors {
            field
            message
          }
        }
      }`,
        {
            variables: {
                metafields: [
                    {
                        ownerId: productId,
                        namespace: "custom",
                        key: "product_description",
                        type: "json",
                        value: productDescriptionRaw,
                    },
                ],
            },
        }
    );

    const descResJSON = await descRes.json();
    const descErrors = descResJSON.data.metafieldsSet.userErrors;
    if (descErrors.length > 0) {
        return data(
            {
                status: "error",
                error: descErrors.map((e) => e.message).join(", "),
                source: "description",
            },
            { status: 400 }
        );
    }

    // ✅ Success
    return data({
        status: "success",
        success: "Product variation and description saved successfully.",
    });
};

export default function ProductForm() {
    const { choicesMap, collectionHandle, collection_id, initialValues, productId, storeName, id, productData } = useLoaderData();
    console.log("productData", productData)
    const fetcher = useFetcher();
    console.log("fetcher", fetcher)
    const [formValues, setFormValues] = useState(initialValues);
    const isSubmitting = fetcher.state !== "idle";
    const [toast, setToast] = useState(false);
    const [error, setError] = useState(null);
    const [success, setSuccess] = useState(null);
    const [outerGroups, setOuterGroups] = useState([]);
    const [newOuterKey, setNewOuterKey] = useState("");
    const [outerKeyError, setOuterKeyError] = useState(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (!fetcher?.data?.data) return;

        const { status, error, success } = fetcher.data.data;

        if (status === "error") {
            setError(error);
        } else if (status === "success") {
            setToast(true);
            setSuccess(success);
            const timeout = setTimeout(() => setToast(false), 4000);
            return () => clearTimeout(timeout);
        }
    }, [fetcher.data]);

    useEffect(() => {
        if (!productData?.metafield?.value) return;

        try {
            const parsed = JSON.parse(productData.metafield.value);
            const groups = Object.entries(parsed).map(([outerKey, innerObj]) => ({
                outerKey,
                innerFields: Object.entries(innerObj).map(([key, value]) => ({ key, value }))
            }));

            setOuterGroups(groups);
        } catch (err) {
            setError(err)
            console.error("Invalid metafield JSON", err);
        } finally {
            setLoading(false)
        }
    }, [productData]);

    const handleChange = (field) => (value) => {
        setError('')
        setFormValues((prev) => ({
            ...prev,
            [field]: value,
        }));
    };

    const handleRedirectToAdminProduct = () => {
        window.top.location.href = `https://admin.shopify.com/store/${storeName}/products/${id}`;
    };


    const handleOuterKeyChange = (index, value) => {
        const updated = [...outerGroups];
        updated[index].outerKey = value;
        setOuterGroups(updated);
    };

    const handleInnerChange = (groupIndex, fieldIndex, field, value) => {
        const updated = [...outerGroups];
        updated[groupIndex].innerFields[fieldIndex][field] = value;
        setOuterGroups(updated);
    };


    const addOuterGroup = () => {
        const trimmed = newOuterKey.trim();

        if (!trimmed) {
            setOuterKeyError("Group name cannot be empty.");
            return;
        }

        const exists = outerGroups.some((group) => group.outerKey === trimmed);
        if (exists) {
            setOuterKeyError("Group name must be unique.");
            return;
        }

        setOuterGroups([
            ...outerGroups,
            { outerKey: trimmed, innerFields: [{ key: "", value: "" }] },
        ]);
        setNewOuterKey("");
        setOuterKeyError(null);
    };

    const addInnerField = (groupIndex) => {
        const updated = [...outerGroups];
        updated[groupIndex].innerFields.push({ key: "", value: "" });
        setOuterGroups(updated);
    };


    const removeOuterGroup = (groupIndex) => {
        const updated = [...outerGroups];
        updated.splice(groupIndex, 1);
        setOuterGroups(updated);
    };

    const removeInnerField = (groupIndex, fieldIndex) => {
        const updated = [...outerGroups];
        if (updated[groupIndex].innerFields.length > 1) {
            updated[groupIndex].innerFields.splice(fieldIndex, 1);
            setOuterGroups(updated);
        }
    };

    const onSubmit = () => {
        const result = {};
        outerGroups.forEach(({ outerKey, innerFields }) => {
            if (!outerKey.trim()) return;
            result[outerKey] = {};
            innerFields.forEach(({ key, value }) => {
                if (key.trim()) {
                    result[outerKey][key] = value;
                }
            });
        });
        setError(null)
        setToast(false);
        setSuccess(null);

        const formData = new FormData();

        // 🟢 Send dynamic product variant fields
        Object.entries(formValues).forEach(([key, value]) => {
            formData.append(key, value);
        });

        // 🟢 Send description/metafield JSON
        formData.append("metafieldData", JSON.stringify(result));

        // 🟢 Send product identifiers
        formData.append("productId", productId);
        formData.append("collectionHandle", collectionHandle);
        formData.append("collectionId", collection_id);

        fetcher.submit(formData, { method: "POST" }); // ✅ Native Remix submission
    };

    return (
        <Frame>
            <Page title="Product Variation">
                <Layout>
                    <Layout.Section>
                        <BlockStack gap="400">
                            <InlineStack>
                                <Button
                                    size="large"
                                    onClick={handleRedirectToAdminProduct}
                                    variant="tertiary"
                                >
                                    ← Back to Product
                                </Button>
                            </InlineStack>
                            {/* ❌ Show error if exists */}
                            {error && (
                                <Banner status="critical" title="Error">
                                    {error}
                                </Banner>
                            )}

                            {/* ✅ Show success toast/banner */}
                            {toast && (
                                <Banner status="success" title="Success">
                                    {success}
                                </Banner>
                            )}

                            {!collectionHandle ? (
                                <Banner status="info" title="No Collection Assigned">
                                    This product is not assigned to any collection. Please assign it to a collection to manage product variants.
                                </Banner>
                            ) : loading ? (
                                <Box padding="400" align="center">
                                    <Spinner size="large" />
                                </Box>
                            ) : (<>
                                <Card sectioned>
                                    <Form method="post">
                                        <BlockStack gap="400">
                                            {Object.entries(choicesMap).map(([label, options]) =>
                                                <Select
                                                    key={label}
                                                    label={label}
                                                    name={label}
                                                    value={formValues[label]}
                                                    options={[
                                                        { label: `Select ${label}`, value: "" },
                                                        ...options.map((o) => ({ label: o, value: o }))
                                                    ]}
                                                    onChange={handleChange(label)}
                                                />

                                            )}
                                        </BlockStack>
                                    </Form>
                                </Card>

                                <Divider />
                                <Text variant="headingXl" as="h2">Product Description</Text>

                                {outerGroups.map((group, groupIndex) => (
                                    <Card key={groupIndex} sectioned>
                                        <BlockStack gap="300">
                                            <InlineStack align="space-between">
                                                <TextField
                                                    value={group.outerKey}
                                                    onChange={(val) =>
                                                        handleOuterKeyChange(groupIndex, val)
                                                    }
                                                />
                                                <Button
                                                    tone="critical"
                                                    variant="primary"
                                                    onClick={() => removeOuterGroup(groupIndex)}
                                                >
                                                    Remove Group
                                                </Button>
                                            </InlineStack>

                                            {group.innerFields.map((field, fieldIndex) => (
                                                <InlineStack key={fieldIndex} gap="200" align="end">
                                                    <TextField
                                                        value={field.key}
                                                        onChange={(val) =>
                                                            handleInnerChange(
                                                                groupIndex,
                                                                fieldIndex,
                                                                "key",
                                                                val
                                                            )
                                                        }
                                                    />
                                                    <TextField
                                                        value={field.value}
                                                        onChange={(val) =>
                                                            handleInnerChange(
                                                                groupIndex,
                                                                fieldIndex,
                                                                "value",
                                                                val
                                                            )
                                                        }
                                                    />
                                                    <Button
                                                        tone="critical"
                                                        variant="secondary"
                                                        size="slim"
                                                        onClick={() =>
                                                            removeInnerField(groupIndex, fieldIndex)
                                                        }
                                                    >
                                                        Remove
                                                    </Button>
                                                </InlineStack>
                                            ))}

                                            <Button
                                                variant="tertiary"
                                                onClick={() => addInnerField(groupIndex)}
                                            >
                                                + Add Data
                                            </Button>
                                        </BlockStack>
                                    </Card>
                                ))}
                                <BlockStack gap="100">
                                    <InlineStack gap="200" align="start">
                                        <TextField
                                            value={newOuterKey}
                                            onChange={(value) => {
                                                setNewOuterKey(value);
                                                if (outerKeyError) setOuterKeyError(null);
                                            }}
                                            placeholder="Enter New Group"
                                            autoComplete="off"
                                        />
                                        <Button onClick={addOuterGroup} variant="primary">
                                            + Add Group
                                        </Button>
                                    </InlineStack>

                                    {outerKeyError && (
                                        <Text tone="critical" variant="bodyMd">
                                            {outerKeyError}
                                        </Text>
                                    )}
                                </BlockStack>
                                <BlockStack gap="200">
                                    <Button onClick={onSubmit} variant="primary" loading={isSubmitting} disabled={isSubmitting}>
                                        save
                                    </Button>
                                </BlockStack>
                            </>)}
                        </BlockStack>
                    </Layout.Section>
                </Layout>
            </Page>
        </Frame>
    );
}
