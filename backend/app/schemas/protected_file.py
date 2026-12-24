"""受保护文件响应模型（不含存储键与本地路径）。"""
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class ProtectedFileDto(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    file_no: str
    original_name: str
    media_type: str
    byte_size: int
    sha256: str
    category: str
    created_at: datetime
