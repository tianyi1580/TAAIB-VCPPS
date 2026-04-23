import requests


BASE_URL = "http://127.0.0.1:8011"


def main():
    health = requests.get(BASE_URL + "/api/basyx/health", timeout = 20).json()
    hierarchy = requests.get(BASE_URL + "/api/basyx/hierarchy", timeout = 20).json()
    assets = requests.get(BASE_URL + "/api/basyx/assets", timeout = 20).json()

    print("BaSyx health:")
    print(health)
    print()

    print("Hierarchy asset count:")
    print(hierarchy.get("assetCount"))
    print()

    print("Asset count:")
    print(assets.get("count"))
    print()

    items = assets.get("items", [])

    if len(items) > 0:
        first_asset = items[0]
        print("First asset:")
        print(first_asset)
        print()

        asset_id = first_asset.get("assetId")

        if asset_id:
            asset_detail = requests.get(
                BASE_URL + "/api/basyx/assets/by-id",
                params = {"asset_id": asset_id},
                timeout = 20
            ).json()

            print("First asset detail:")
            print(asset_detail)
            print()


if __name__ == "__main__":
    main()