import os
import hashlib
from langchain_community.document_loaders import TextLoader, PyPDFLoader
from utils.logger_handler import logger

def get_file_md5(file_path):
    try:
        with open(file_path, "rb") as f:
            return hashlib.md5(f.read()).hexdigest()
    except Exception as e:
        logger.error(f"[md5计算]文件{file_path}不存在")
        return None

def listdir_with_allowed_type(path: str, allowed_types: tuple) -> list[str]:
    """
    获取指定目录下的文件列表（支持相对路径自动拼接为绝对路径）
    """
    # 使用 os.path.join 正确处理路径
    abs_path = os.path.join(os.getcwd(), path)

    # 使用 os.path.normpath 处理 ..
    abs_path = os.path.normpath(abs_path)

    logger.info(f"[路径处理] 路径 '{path}' 已标准化为: '{abs_path}'")
    path = abs_path

    # 2. 检查拼接后的路径是否为文件夹
    if not os.path.isdir(path):
        logger.error(f"[listdir_with_allowed_type] 路径无效或不是文件夹: {path}")
        logger.error(f"[路径处理] 尝试使用 'data' 路径")
        # 尝试直接使用 data 目录
        path = os.path.join(os.getcwd(), "data")
        if not os.path.isdir(path):
            logger.error(f"[路径处理] 'data' 目录也不存在: {path}")
            # 给出一个友好的提示，告诉用户当前程序的工作目录在哪里，方便排查
            logger.error(f"[路径提示] 当前程序工作目录 (cwd): {os.getcwd()}")
            return []
        else:
            logger.info(f"[路径处理] 使用 'data' 目录: {path}")

    file_list = []
    try:
        for filename in os.listdir(path):
            file_path = os.path.join(path, filename)
            if os.path.isfile(file_path) and filename.endswith(allowed_types):
                file_list.append(file_path)
    except Exception as e:
        logger.error(f"[文件遍历] 读取目录 {path} 时出错: {e}")

    return file_list

def pdf_loader(filepath, password=""):
    try:

        if not os.path.isabs(filepath):
             filepath = os.path.abspath(filepath)
        return PyPDFLoader(filepath).load()
    except Exception as e:
        logger.error(f"PDF加载失败:{filepath}, {e}")
        return []

def txt_loader(filepath):
    try:

        if not os.path.isabs(filepath):
             filepath = os.path.abspath(filepath)
        return TextLoader(filepath, encoding="utf-8").load()
    except Exception as e:
        logger.error(f"TXT加载失败:{filepath}, {e}")
        return []
