from abc import ABC, abstractclassmethod
from typing import Optional, Union
import os

# 使用阿里云 OpenAI 兼容接口，支持所有 Qwen 新版模型（包括 qwen3.5-flash 系列）
from langchain_openai import ChatOpenAI
from langchain_community.embeddings import DashScopeEmbeddings
from langchain_core.language_models import BaseChatModel
from langchain_core.embeddings import Embeddings

from utils.config_handler import rag_conf

# 阿里云 DashScope OpenAI 兼容接入点
# 注意：末尾不要加斜杠，LangChain 会自动追加 /v1/chat/completions 等路径
_DASHSCOPE_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"


class BaseModelFactory(ABC):
    @abstractclassmethod
    def generator(self) -> Optional[Union[Embeddings, BaseChatModel]]:
        pass


class ChatModelFactory(BaseModelFactory):
    def generator(self) -> Optional[Union[Embeddings, BaseChatModel]]:
        # 检查 API Key 是否配置
        api_key = os.environ.get("DASHSCOPE_API_KEY")
        if not api_key:
            raise ValueError(
                "DASHSCOPE_API_KEY 环境变量未设置。请通过以下方式设置：\n"
                "Windows PowerShell: $env:DASHSCOPE_API_KEY = '你的密钥'\n"
                "Windows CMD: set DASHSCOPE_API_KEY=你的密钥\n"
                "Linux/macOS: export DASHSCOPE_API_KEY=你的密钥"
            )
        
        model_name = rag_conf.get("chat_model_name", "qwen-plus")
        print(f"[DEBUG] 使用模型: {model_name}, API Key 已配置，BASE_URL: {_DASHSCOPE_BASE_URL}")
        
        # 通过 OpenAI 兼容接口调用阿里云模型，支持全系列 Qwen 模型
        return ChatOpenAI(
            model=model_name,
            openai_api_key=api_key,
            openai_api_base=_DASHSCOPE_BASE_URL,
            streaming=True,
            # 可选：设置超时等参数
            timeout=60,
        )


class EmbeddingsFactory(BaseModelFactory):
    def generator(self) -> Optional[Union[Embeddings, BaseChatModel]]:
        # ⚠️ 关键修复：Embedding 模型必须使用 model_name 参数，而不是 model
        # 同时建议检查配置文件，确保这里读取的是 embedding 模型的名字（如 text-embedding-v2）
        model_name = rag_conf.get("embedding_model_name", "text-embedding-v2")

        return DashScopeEmbeddings(
            model=model_name,
            # 如果有 API Key 环境变量问题，也可以在这里显式传入：
            # dashscope_api_key="sk-xxx"
        )


# 单例模式初始化（可选，避免重复创建）
chat_model = ChatModelFactory().generator()
embed_model = EmbeddingsFactory().generator()