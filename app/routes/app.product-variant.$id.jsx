import {
    Page,
    Layout,
    Card,
    Button,
    Banner,
    Frame,
    BlockStack,
    InlineStack,
    Text,
    TextField,
    Box,
    Spinner,
    Autocomplete,
    InlineError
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

export const loader = async ({ params, request }) => {
    const { id } = params;
    const { admin, session } = await loadCriticalData({ request });
    const storeName = session.shop.replace('.myshopify.com', '')
    const productId = `gid://shopify/Product/${id}`;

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

    return {
        productId,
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
    try {
        const { admin } = await loadCriticalData({ request });
        const form = await request.formData();
        const productId = form.get("productId");
        const productDescriptionRaw = form.get("metafieldData");

        // Validation check
        if (!productId || !productDescriptionRaw) {
            return data(
                {
                    status: "error",
                    error: "Missing productId or metafieldData in form data.",
                    source: "validation",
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

        // Catch GraphQL errors (not just userErrors)
        if (descResJSON.errors) {
            return data(
                {
                    status: "error",
                    error: descResJSON.errors.map((e) => e.message).join(", "),
                    source: "graphql",
                },
                { status: 500 }
            );
        }

        const descErrors = descResJSON.data?.metafieldsSet?.userErrors || [];

        if (descErrors.length > 0) {
            return data(
                {
                    status: "error",
                    error: descErrors.map((e) => e.message).join(", "),
                    source: "userErrors",
                },
                { status: 400 }
            );
        }

        // ✅ Success
        return data({
            status: "success",
            success: "Product description saved successfully.",
        });

    } catch (err) {
        // Catch unexpected or runtime errors
        console.error("Unexpected error in action:", err);
        return data(
            {
                status: "error",
                error: err.message || "Unexpected error occurred.",
                source: "exception",
            },
            { status: 500 }
        );
    }
};

export default function ProductForm() {
    const { productId, storeName, id, productData } = useLoaderData();
    const fetcher = useFetcher();
    const isSubmitting = fetcher.state !== "idle";
    const [toast, setToast] = useState(false);
    const [error, setError] = useState(null);
    const [success, setSuccess] = useState(null);
    const [data, setData] = useState({});
    const [newOuterKey, setNewOuterKey] = useState("");
    const [outerKeyError, setOuterKeyError] = useState(null);
    const [loading, setLoading] = useState(true);
    const [editingKeys, setEditingKeys] = useState({}); // temp keys per path
    const [keyErrors, setKeyErrors] = useState({}); // errors per path

    const keySuggestions = [
        { value: "Band Width", label: "Band Width" },
        { value: "Width", label: "Width" },
        { value: "Length", label: "Length" },
        { value: "Depth", label: "Depth" },
        { value: "Metal Weight", label: "Metal Weight" },
        { value: "Backing", label: "Backing" },
        { value: "Stone Type", label: "Stone Type" },
        { value: "Shape", label: "Shape" },
        { value: "Quantity", label: "Quantity" },
        { value: "Total Carat Weight", label: "Total Carat Weight" },
        { value: "Dimensions", label: "Dimensions" },
        { value: "Setting", label: "Setting" },
        { value: "Average Color", label: "Average Color" },
        { value: "Average Clarity", label: "Average Clarity" },
        { value: "Average Cut", label: "Average Cut" },
        { value: "Treatment", label: "Treatment" }
    ];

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
        if (!productData) {
            setLoading(false);
            return;
        }
        try {
            if (!productData.metafield?.value) {
                setData({});
            } else {
                setData(JSON.parse(productData.metafield.value));
            }
        } catch (err) {
            setError(err.message);
            console.error("Invalid metafield JSON", err);
        } finally {
            setLoading(false);
        }
    }, [productData]);

    const handleRedirectToAdminProduct = () => {
        window.top.location.href = `https://admin.shopify.com/store/${storeName}/products/${id}`;
    };

    const updateNested = (obj, path, value) => {
        const newObj = { ...obj };
        let current = newObj;
        for (let i = 0; i < path.length - 1; i++) {
            if (current[path[i]] === undefined) {
                current[path[i]] = {};
            }
            current = current[path[i]];
        }
        current[path[path.length - 1]] = value;
        return newObj;
    };

    const handleInputChange = (path, value) => {
        setData((prevData) => updateNested(prevData, path, value));
    };

    const handleKeyTempChange = (path, tempKey) => {
        const pathStr = path.join(".");
        setKeyErrors((prev) => {
            const copy = { ...prev };
            delete copy[pathStr];
            return copy;
        });
        setEditingKeys((prev) => ({ ...prev, [pathStr]: tempKey }));
    };

    // old commitKeyChange
    // const commitKeyChange = (path, finalKey) => {
    //     const pathStr = path.join(".");
    //     setEditingKeys((prev) => {
    //         const copy = { ...prev };
    //         delete copy[pathStr];
    //         return copy;
    //     });

    //     setData((prevData) => {
    //         const newObj = structuredClone(prevData);
    //         const parentPath = path.slice(0, -1);
    //         const oldKey = path[path.length - 1];

    //         let parent = newObj;
    //         for (const key of parentPath) {
    //             parent = parent[key];
    //         }

    //         // Prevent duplicate
    //         if (parent.hasOwnProperty(finalKey) && finalKey !== oldKey) {
    //             setKeyErrors((prev) => ({ ...prev, [pathStr]: `"${finalKey}" already exists` }));
    //             return prevData;
    //         }

    //         // Clear error
    //         setKeyErrors((prev) => {
    //             const copy = { ...prev };
    //             delete copy[pathStr];
    //             return copy;
    //         });

    //         // Commit change
    //         const newValue = parent[oldKey];
    //         delete parent[oldKey];
    //         parent[finalKey] = newValue;

    //         return newObj;
    //     });
    // };

    // const handleKeyChange = (path, newKey) => {
    //     setData((prevData) => {
    //         const newObj = structuredClone(prevData); // deep clone
    //         const parentPath = path.slice(0, -1);
    //         const oldKey = path[path.length - 1];

    //         let parent = newObj;
    //         for (const key of parentPath) {
    //             parent = parent[key];
    //         }

    //         const valueToKeep = parent[oldKey];

    //         // Step 1: Add new key, even if it already exists
    //         parent[newKey] = valueToKeep;

    //         // Step 2: Delete the old key only if it's different
    //         if (oldKey !== newKey) {
    //             delete parent[oldKey];
    //         }

    //         return newObj;
    //     });
    // };

    const commitKeyChange = (path, finalKey) => {
        const pathStr = path.join(".");

        // Stop editing state for this key
        setEditingKeys((prev) => {
            const copy = { ...prev };
            delete copy[pathStr];
            return copy;
        });

        setData((prevData) => {
            const newObj = structuredClone(prevData);
            const parentPath = path.slice(0, -1);
            const oldKey = path[path.length - 1];

            let parent = newObj;
            for (const key of parentPath) {
                parent = parent[key];
            }

            // Prevent duplicate keys
            if (parent.hasOwnProperty(finalKey) && finalKey !== oldKey) {
                setKeyErrors((prev) => ({
                    ...prev,
                    [pathStr]: `"${finalKey}" already exists`
                }));
                return prevData; // don't change anything
            }

            // Clear any previous errors
            setKeyErrors((prev) => {
                const copy = { ...prev };
                delete copy[pathStr];
                return copy;
            });

            // --- Preserve order when renaming ---
            const updatedParent = Object.fromEntries(
                Object.entries(parent).map(([k, v]) =>
                    k === oldKey ? [finalKey, v] : [k, v]
                )
            );

            // Put updated object back in the right place
            if (parentPath.length === 0) {
                return updatedParent; // top-level rename
            } else {
                let root = newObj;
                for (const key of parentPath.slice(0, -1)) {
                    root = root[key];
                }
                root[parentPath[parentPath.length - 1]] = updatedParent;
            }

            return newObj;
        });
    };

    // Old handleKeyChange function 
    const handleKeyChange = (path, newKey) => {
        console.log("path....", path)
        setData((prevData) => {
            const newObj = structuredClone(prevData);
            const parentPath = path.slice(0, -1);
            const oldKey = path[path.length - 1];

            let parent = newObj;
            for (const key of parentPath) {
                parent = parent[key];
            }

            if (parent.hasOwnProperty(newKey) && newKey !== oldKey) {
                return prevData; // return unchanged
            }

            const newValue = parent[oldKey];
            delete parent[oldKey];
            parent[newKey] = newValue;

            return newObj;
        });
    };

    const addTwoLevelSection = () => {
        const trimmed = newOuterKey.trim();
        if (!trimmed) {
            setOuterKeyError("Section name cannot be empty.");
            return;
        }
        if (data.hasOwnProperty(trimmed)) {
            setOuterKeyError("Section name must be unique.");
            return;
        }
        const newGroup = { ...data, [trimmed]: { "": "" } };
        setData(newGroup);
        setNewOuterKey("");
        setOuterKeyError(null);
    };

    const addThreeLevelSection = () => {
        const trimmed = newOuterKey.trim();
        if (!trimmed) {
            setOuterKeyError("Section name cannot be empty.");
            return;
        }
        if (data.hasOwnProperty(trimmed)) {
            setOuterKeyError("Section name must be unique.");
            return;
        }
        const newGroup = { ...data, [trimmed]: { "": { "": "" } } };
        setData(newGroup);
        setNewOuterKey("");
        setOuterKeyError(null);
    };

    const removeGroup = (path) => {
        const newObj = { ...data };
        let current = newObj;
        for (let i = 0; i < path.length - 1; i++) {
            current = current[path[i]];
        }
        delete current[path[path.length - 1]];
        setData(newObj);
    };

    const addNestedGroup = (path) => {
        const newObj = { ...data };
        let current = newObj;
        for (let i = 0; i < path.length; i++) {
            current = current[path[i]];
        }
        current[""] = { "": "" };
        setData(newObj);
    };

    const addField = (path) => {
        const newObj = { ...data };
        let current = newObj;
        for (let i = 0; i < path.length; i++) {
            current = current[path[i]];
        }
        current[""] = "";
        setData(newObj);
    };

    const hasEmptyKeyOrValue = (obj) => {
        for (const [key, value] of Object.entries(obj)) {
            // Key check
            if (!key || key.trim() === "") {
                return true;
            }

            // Value check
            if (typeof value === "object" && value !== null) {
                // Recurse into nested object
                if (hasEmptyKeyOrValue(value)) return true;
            } else {
                // Primitive value
                if (value === "" || value === null || value === undefined) {
                    return true;
                }
            }
        }
        return false;
    };

    const onSubmit = () => {
        setError(null);
        setToast(false);
        setSuccess(null);

        console.log("dhruvin", data)

        // Validate: ensure all keys and values are non-empty
        if (hasEmptyKeyOrValue(data)) {
            setError("All keys and values must be filled. Remove or complete empty fields before submitting.");
            // Scroll to top when error is set
            window.scrollTo({
                top: 0,
                behavior: "smooth"
            });
            return;
        }

        const formData = new FormData();
        formData.append("metafieldData", JSON.stringify(data));
        formData.append("productId", productId);
        fetcher.submit(formData, { method: "POST" });
    };

    const getAltBg = (path, index) => {
        // Path length 1 means we're one level deep (e.g., ["Accent Gemstones"])
        // The next level (diamond1, diamond2) will have path.length === 2
        if (path.length === 1) {
            return index % 2 === 0 ? "#000000" : "#ffffff"; // light gray / white
        }
        return "#ffffff";
    };

    const renderFields = (obj, path = []) => {

        return Object.entries(obj).map(([key, value], index) => {
            const currentPath = [...path, key];

            // check value is object, not null & not array
            const isNestedObject = typeof value === "object" && value !== null && !Array.isArray(value);

            const hasNestedObject = Object.values(value).some(v => typeof v === "object" && v !== null);

            return (
                <Card key={`${path.join('.')}-${index}`} sectioned>
                    <BlockStack gap="400" >
                        {isNestedObject ? (
                            // Render a nested object section
                            <BlockStack gap="500">
                                <InlineStack align="space-between" >
                                    <TextField
                                        value={editingKeys[currentPath.join(".")] ?? key}
                                        error={keyErrors[currentPath.join(".")]}
                                        onChange={(val) => handleKeyTempChange(currentPath, val)}
                                        onBlur={() => commitKeyChange(currentPath, editingKeys[currentPath.join(".")] ?? key)}
                                    />
                                    {/* <TextField
                                        value={key}
                                        onChange={(val) => handleKeyChange(currentPath, val)}
                                    /> */}
                                    <InlineStack blockAlign="start">
                                        <Button
                                            tone="critical"
                                            variant="primary"
                                            onClick={() => removeGroup(currentPath)}
                                        >
                                            Remove Section
                                        </Button>
                                    </InlineStack>
                                </InlineStack>
                                {renderFields(value, currentPath)}
                                <Button
                                    variant="tertiary"
                                    onClick={() => hasNestedObject ? addNestedGroup(currentPath) : addField(currentPath)}
                                >
                                    {hasNestedObject ? "+ Add Sub-section" : "+ Add Data"}
                                </Button>
                            </BlockStack>
                        ) : (
                            // Render a simple key-value pair field
                            <InlineStack gap="400" align="end">
                                <Autocomplete
                                    options={keySuggestions}
                                    selected={[editingKeys[currentPath.join(".")] ?? key]}
                                    textField={
                                        <Autocomplete.TextField
                                            label=""
                                            value={editingKeys[currentPath.join(".")] ?? key}
                                            error={keyErrors[currentPath.join(".")]}
                                            onChange={(val) => handleKeyTempChange(currentPath, val)}
                                            onBlur={() => commitKeyChange(currentPath, editingKeys[currentPath.join(".")] ?? key)}
                                        />
                                    }
                                    onSelect={(selected) => commitKeyChange(currentPath, selected[0])}
                                />
                                {/* <Autocomplete
                                    options={keySuggestions}
                                    selected={[key]}
                                    textField={
                                        <Autocomplete.TextField
                                            label=""
                                            value={key}
                                            onChange={(val) => handleKeyChange(currentPath, val)}
                                        />
                                    }
                                    onSelect={(selected) =>
                                        handleKeyChange(currentPath, selected[0])
                                    }
                                /> */}
                                {/* <TextField
                                    value={key}
                                    onChange={(val) => handleKeyChange(currentPath, val)}
                                /> */}
                                <TextField
                                    value={value}
                                    onChange={(val) => handleInputChange(currentPath, val)}
                                />
                                <InlineStack blockAlign="start">
                                    <Button
                                        tone="critical"
                                        variant="secondary"
                                        size="slim"
                                        onClick={() => removeGroup(currentPath)}
                                    >
                                        Remove
                                    </Button>
                                </InlineStack>
                            </InlineStack>
                        )}
                    </BlockStack>
                </Card >
            );
        });
    };

    return (
        <Frame>
            <Page title="Product Description">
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
                            {error && <Banner tone="critical" title="Error">{error}</Banner>}
                            {toast && <Banner tone="success" title="Success">{success}</Banner>}

                            {loading ? (
                                <Box padding="400" align="center"><Spinner size="large" /></Box>
                            ) : (
                                <>
                                    {Object.keys(data).length > 0 ? (
                                        renderFields(data)
                                    ) : (
                                        <Text>No data yet. Add a section to get started.</Text>
                                    )}
                                    <BlockStack gap="100">
                                        <InlineStack gap="200" align="start" block-end="200">
                                            <TextField
                                                value={newOuterKey}
                                                onChange={(value) => {
                                                    setNewOuterKey(value);
                                                    if (outerKeyError) setOuterKeyError(null);
                                                }}
                                                placeholder="Enter New Section"
                                                autoComplete="off"
                                                error={outerKeyError}
                                            />
                                            <InlineStack gap="200" blockAlign="start" wrap={false}>
                                                <Button onClick={addTwoLevelSection} variant="primary">
                                                    + Add 2-Level
                                                </Button>
                                                <Button onClick={addThreeLevelSection} variant="primary">
                                                    + Add 3-Level
                                                </Button>
                                            </InlineStack>
                                        </InlineStack>
                                    </BlockStack>
                                    <BlockStack gap="200">
                                        <Button onClick={onSubmit} variant="primary" loading={isSubmitting} disabled={isSubmitting}>
                                            Save
                                        </Button>
                                    </BlockStack>
                                </>
                            )}
                        </BlockStack>
                    </Layout.Section>
                </Layout>
            </Page>
        </Frame>
    );
}
