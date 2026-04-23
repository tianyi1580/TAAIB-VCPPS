from fastapi import APIRouter, HTTPException
import basyx_service


router = APIRouter(prefix = "/api/basyx", tags = ["basyx"])


@router.get("/health")
def basyx_health():
    try:
        shell_payload = basyx_service.get_shells_raw()
        submodel_payload = basyx_service.get_submodels_raw()

        return {
            "status": "ok",
            "shellCount": len(shell_payload.get("result", [])),
            "submodelCount": len(submodel_payload.get("result", []))
        }
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))


@router.get("/shells")
def get_shells():
    try:
        return {
            "items": basyx_service.get_shells(),
            "count": len(basyx_service.get_shells())
        }
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))


@router.get("/submodels")
def get_submodels():
    try:
        return {
            "items": basyx_service.get_submodels(),
            "count": len(basyx_service.get_submodels())
        }
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))


@router.get("/zones")
def get_zones():
    try:
        zones = basyx_service.get_zone_view()

        return {
            "items": zones,
            "count": len(zones)
        }
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))


@router.get("/submodels/by-id")
def get_submodel_by_id(submodel_id: str):
    try:
        return basyx_service.get_submodel_by_id(submodel_id)
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))
    
    
@router.get("/zones/by-id")
def get_zone_by_id(zone_id: str):
    try:
        zone = basyx_service.get_zone_detail_by_id(zone_id)

        if zone is None:
            raise HTTPException(status_code = 404, detail = "Zone not found")

        return zone
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))
    

@router.get("/submodels/local-by-id")
def get_submodel_local_by_id(submodel_id: str):
    try:
        submodel = basyx_service.get_submodel_local_by_id(submodel_id)

        if submodel is None:
            raise HTTPException(status_code = 404, detail = "Submodel not found")

        return submodel
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))
    
    
@router.get("/hierarchy")
def get_hierarchy():
    try:
        return basyx_service.get_plant_hierarchy()
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))


@router.get("/assets")
def get_assets():
    try:
        assets = basyx_service.get_asset_summaries()

        return {
            "items": assets,
            "count": len(assets)
        }
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))


@router.get("/assets/by-id")
def get_asset_by_id(asset_id: str):
    try:
        asset = basyx_service.get_asset_detail(asset_id)

        if asset is None:
            raise HTTPException(status_code = 404, detail = "Asset not found")

        return asset
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code = 502, detail = str(error))