import sys
import os

# 模拟 app.py 的路径设置
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

try:
    from model.factory import chat_model
    print("SUCCESS: model.factory import success")
except Exception as e:
    print(f"FAILED: model.factory import failed: {e}")
    import traceback
    traceback.print_exc()

try:
    from langchain_openai import ChatOpenAI
    print("SUCCESS: langchain_openai import success")
except Exception as e:
    print(f"FAILED: langchain_openai import failed: {e}")
    import traceback
    traceback.print_exc()