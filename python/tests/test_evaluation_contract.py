from trustlayer import EvaluationResponse, FieldProvenance


def test_evaluation_response_matches_os_contract():
    response = EvaluationResponse.model_validate(
        {
            "session_id": "sess_contract",
            "human_probability": 0.6,
            "deepfake_risk": 0.1,
            "integrity_score": 72,
            "recommendation": "restrict",
            "reasons": ["insufficient evidence"],
            "confidence": 0.4,
            "trust_score": {
                "trust_score": 72,
                "confidence": 0.4,
                "status": "trusted",
                "reasons": [],
            },
            "risk_score": {
                "risk_score": 28,
                "level": "moderate",
                "factors": [],
                "confidence": 0.4,
                "primary_factors": [],
            },
            "explanation": ["insufficient evidence"],
            "modules": {"marketplace": {"recommendation": "review"}},
            "field_provenance": [
                {
                    "field": "human_probability",
                    "source": "calibrated_map",
                    "note": "research model",
                }
            ],
            "shadow_scores": {"next-model": {"score": 0.5}},
            "created_at": "2026-12-08T00:00:00Z",
        }
    )

    assert response.recommendation == "restrict"
    assert response.modules is not None
    assert response.modules.marketplace == {"recommendation": "review"}
    assert response.field_provenance == [
        FieldProvenance(
            field="human_probability",
            source="calibrated_map",
            note="research model",
        )
    ]
    assert response.shadow_scores == {"next-model": {"score": 0.5}}
